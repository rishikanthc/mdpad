//! mdpad's WebAssembly module: one live `zmd.Document` plus what the editor
//! needs around it.
//!
//! The page is cut into *segments*: segment 0 is whatever precedes the first
//! top-level block (usually nothing), segment k ≥ 1 is top-level block k-1
//! plus the blank lines after it. Segments tile the text, so the editor's
//! highlight layer and the preview are both one element per segment, and an
//! edit replaces only the segments it touched (`Result`): zmd re-parses a
//! few blocks, mdpad re-renders those and the DOM swaps a handful of nodes.
//!
//! Offsets crossing the boundary are UTF-16 code units (what a textarea
//! speaks); the document is UTF-8. Conversions scan from a cached position,
//! so typing near the same place costs a few bytes, not a scan from the top.

const std = @import("std");
const zmd = @import("zmd");

const Node = zmd.Node;
const none = zmd.none;
const gpa = std.heap.wasm_allocator;

// Freestanding: no stderr. zmd's debug-only verifier references
// std.debug.print; route it to an Io that does nothing.
pub const std_options_debug_threaded_io: ?*std.Io.Threaded = null;
pub const std_options_debug_io: std.Io = std.Io.failing;

var doc: ?*zmd.Document = null;
/// Top-level block node indices, current and before the last edit.
var blocks: std.ArrayList(u32) = .empty;
var old_blocks: std.ArrayList(u32) = .empty;
/// Output of the last render / outline / html call.
var out: std.ArrayList(u8) = .empty;
/// Per rendered segment: HTML offset, UTF-16 length, flags; then the end.
var meta: std.ArrayList(u32) = .empty;
var scratch: std.ArrayList(Node) = .empty;
var pv: std.ArrayList(u8) = .empty;
var spans: std.ArrayList(Span) = .empty;

/// What the last edit replaced: segments [a, b_old) of the previous render
/// became [a, b_new). Then: segment count, full re-parse, node count,
/// re-parsed bytes.
const Result = extern struct {
    a: u32 = 0,
    b_old: u32 = 0,
    b_new: u32 = 0,
    count: u32 = 0,
    full: u32 = 1,
    nodes: u32 = 0,
    reparsed: u32 = 0,
    // stats (mdp_stats)
    words: u32 = 0,
    lines: u32 = 0,
    chars: u32 = 0,
};
var result: Result = .{};

// ---- memory ----

export fn mdp_alloc(n: usize) ?[*]u8 {
    const s = gpa.alloc(u8, @max(n, 1)) catch return null;
    return s.ptr;
}

export fn mdp_free(p: [*]u8, n: usize) void {
    gpa.free(p[0..@max(n, 1)]);
}

// ---- the document ----

fn src() []const u8 {
    return doc.?.src.items;
}

fn nodes() []const Node {
    return doc.?.nodes.items;
}

export fn mdp_init(opts: u32) i32 {
    if (doc != null) return 0;
    doc = zmd.Document.create(gpa, "", @bitCast(opts)) catch return -1;
    collectBlocks(&blocks) catch return -1;
    return 0;
}

export fn mdp_set_options(opts: u32) i32 {
    const d = doc orelse return -1;
    swapBlocks();
    _ = d.setOptions(@bitCast(opts)) catch return -1;
    return finish(true);
}

export fn mdp_set_text(p: ?[*]const u8, n: usize) i32 {
    const d = doc orelse return -1;
    swapBlocks();
    _ = d.setText(if (p) |q| q[0..n] else "") catch return -1;
    cache = .{};
    return finish(true);
}

/// Replace `del` UTF-16 units at UTF-16 offset `at` with UTF-8 `ins`.
export fn mdp_edit(at: u32, del: u32, ins: ?[*]const u8, n: usize) i32 {
    const d = doc orelse return -1;
    const b0 = byteFromU16(at);
    const b1 = byteFromU16(at + del);
    swapBlocks();
    _ = d.edit(b0, b1 - b0, if (ins) |q| q[0..n] else "") catch return -1;
    // Everything before the edit is unchanged, so this pair stays true.
    cache = .{ .b = b0, .u = at };
    return finish(false);
}

export fn mdp_result() *const Result {
    return &result;
}

fn swapBlocks() void {
    std.mem.swap(std.ArrayList(u32), &blocks, &old_blocks);
}

fn collectBlocks(list: *std.ArrayList(u32)) !void {
    list.clearRetainingCapacity();
    const ns = nodes();
    if (ns.len < 2) return;
    var i: u32 = 1;
    while (i != none and i < ns.len) : (i = ns[i].next) try list.append(gpa, i);
}

/// The last top-level block whose node index is ≤ `n`, or -1.
fn blockAtOrBefore(list: []const u32, n: u32) i64 {
    var lo: usize = 0;
    var hi: usize = list.len;
    while (lo < hi) {
        const mid = (lo + hi) / 2;
        if (list[mid] <= n) lo = mid + 1 else hi = mid;
    }
    return @as(i64, @intCast(lo)) - 1;
}

/// The first top-level block whose node index is ≥ `n`.
fn blockAtOrAfter(list: []const u32, n: u32) usize {
    var lo: usize = 0;
    var hi: usize = list.len;
    while (lo < hi) {
        const mid = (lo + hi) / 2;
        if (list[mid] < n) lo = mid + 1 else hi = mid;
    }
    return lo;
}

fn finish(force_full: bool) i32 {
    collectBlocks(&blocks) catch return -1;
    const c = doc.?.last_change;
    const n_old: u32 = @intCast(old_blocks.items.len + 1);
    const n_new: u32 = @intCast(blocks.items.len + 1);
    result.count = n_new;
    result.nodes = @intCast(nodes().len);
    result.reparsed = c.new_byte_end - c.byte_start;
    result.full = @intFromBool(force_full or c.full != 0);
    result.a = 0;
    result.b_old = n_old;
    result.b_new = n_new;
    if (result.full != 0) return 0;

    // Segment of block k is k + 1. Re-render from the segment before the
    // first touched block (its trailing gap may have changed) through two
    // blocks past the change: a block's look can depend on the next two
    // (a `{#id .wide}` line speaks for the block after it, whose caption
    // comes after that).
    const k_lo = blockAtOrBefore(old_blocks.items, c.node_start);
    const k_hi = blockAtOrAfter(old_blocks.items, c.old_node_end);
    const a: u32 = @intCast(@max(0, k_lo));
    const keep_from: usize = @min(old_blocks.items.len, k_hi + 2); // block index
    const tail: u32 = @intCast(old_blocks.items.len - keep_from);
    if (n_new < tail or n_new - tail < a) {
        result.full = 1;
        return 0;
    }
    result.a = a;
    result.b_old = n_old - tail;
    result.b_new = n_new - tail;
    return 0;
}

// ---- UTF-16 ↔ UTF-8 ----

var cache: struct { b: u32 = 0, u: u32 = 0 } = .{};

fn seqLen(lead: u8) u32 {
    return if (lead < 0x80) 1 else if (lead < 0xE0) 2 else if (lead < 0xF0) 3 else 4;
}

fn byteFromU16(u: u32) u32 {
    const s = src();
    if (cache.b > s.len) cache = .{};
    while (cache.u > u and cache.b > 0) {
        var b = cache.b - 1;
        while (b > 0 and s[b] & 0xC0 == 0x80) b -= 1;
        cache.u -= if (cache.b - b == 4) 2 else 1;
        cache.b = b;
    }
    while (cache.u < u and cache.b < s.len) {
        const l = seqLen(s[cache.b]);
        cache.u += if (l == 4) 2 else 1;
        cache.b = @min(cache.b + l, @as(u32, @intCast(s.len)));
    }
    return cache.b;
}

fn u16FromByte(target: u32) u32 {
    const s = src();
    if (cache.b > s.len) cache = .{};
    const t = @min(target, @as(u32, @intCast(s.len)));
    while (cache.b > t) {
        var b = cache.b - 1;
        while (b > 0 and s[b] & 0xC0 == 0x80) b -= 1;
        cache.u -= if (cache.b - b == 4) 2 else 1;
        cache.b = b;
    }
    while (cache.b < t) {
        const l = seqLen(s[cache.b]);
        cache.u += if (l == 4) 2 else 1;
        cache.b += l;
    }
    return cache.u;
}

export fn mdp_u16_from_byte(b: u32) u32 {
    return u16FromByte(b);
}

// ---- rendering ----

export fn mdp_out_ptr() [*]const u8 {
    return out.items.ptr;
}
export fn mdp_out_len() usize {
    return out.items.len;
}
export fn mdp_meta_ptr() [*]const u32 {
    return meta.items.ptr;
}
export fn mdp_text_ptr() [*]const u8 {
    return src().ptr;
}
export fn mdp_text_len() usize {
    return src().len;
}

/// Source byte range and node range of segment `seg`.
const Seg = struct { s: u32, e: u32, n0: u32, n1: u32 };

fn segment(seg: u32) Seg {
    const bl = blocks.items;
    const ns = nodes();
    const len: u32 = @intCast(src().len);
    // Segments start at line starts, so each can be its own block in the
    // highlight layer (indentation before a block belongs to it).
    const start_of = struct {
        fn f(list: []const u32, all: []const Node, k: usize, end: u32) u32 {
            return if (k < list.len) lineStart(src(), all[list[k]].outer_off) else end;
        }
    }.f;
    if (seg == 0) return .{ .s = 0, .e = start_of(bl, ns, 0, len), .n0 = 0, .n1 = 0 };
    const k = seg - 1;
    const n_end: u32 = if (k + 1 < bl.len) bl[k + 1] else @intCast(ns.len);
    return .{ .s = start_of(bl, ns, k, len), .e = start_of(bl, ns, k + 1, len), .n0 = bl[k], .n1 = n_end };
}

/// Render segments [a, b) for the live editor into `out`. `meta` holds, per
/// segment: its HTML offset, its UTF-16 length and flags (bit 0: it opens
/// with a rendered widget, see `live`); then the end offset.
export fn mdp_render(a: u32, b: u32) i32 {
    out.clearRetainingCapacity();
    meta.clearRetainingCapacity();
    const count: u32 = @intCast(blocks.items.len + 1);
    var seg = a;
    while (seg < @min(b, count)) : (seg += 1) {
        const sg = segment(seg);
        meta.append(gpa, @intCast(out.items.len)) catch return -1;
        const r = live(sg, seg + 1 == count) catch return -1;
        meta.append(gpa, r.units) catch return -1;
        meta.append(gpa, r.flags) catch return -1;
    }
    meta.append(gpa, @intCast(out.items.len)) catch return -1;
    return 0;
}

/// One top-level block through zmd's HTML renderer: copy its subtree under
/// a document node, indices rebased.
fn preview(sg: Seg) !void {
    const ns = nodes();
    scratch.clearRetainingCapacity();
    var root = ns[0];
    root.next = none;
    try scratch.append(gpa, root);
    const base = sg.n0 - 1;
    for (ns[sg.n0..sg.n1]) |n| {
        var m = n;
        m.parent = if (n.parent == 0 or n.parent == none) 0 else n.parent - base;
        m.next = if (n.next == none or n.next >= sg.n1) none else n.next - base;
        try scratch.append(gpa, m);
    }
    // Its own buffer: the renderer looks at the previous byte for newlines.
    pv.clearRetainingCapacity();
    try zmd.html.render(gpa, &pv, src(), scratch.items);
    try out.appendSlice(gpa, pv.items);
}

// ---- the live view ----
//
// A segment renders as one `<div class="ln">` per source line, holding that
// line's text verbatim (newlines are the line boundaries). Syntax becomes
// spans over the text:
//
//   el     an inline element (emphasis, link, code, …) with its source range
//          as data-a/data-b, UTF-16 offsets from the segment start. The
//          editor marks the elements around the caret `.on`.
//   mk     inline markup (`**`, `[`, `](url)`), hidden unless its el is on.
//   lm     line markup (`# `, `> `, `---`), hidden unless its line is on.
//   bu ol  list markers; tk a task box.
//
// Every character of the line is in exactly one text node, in order, so
// the editor maps DOM positions to offsets by summing text lengths. The
// only other content is `.w` (contenteditable=false widgets: images, the
// rendered form of tables and display math), which the editor skips.

const Span = struct { s: u32, e: u32, cls: Cls, ord: u32, aux_s: u32 = 0, aux_e: u32 = 0 };

const Cls = enum(u8) {
    // elements (revealable)
    em, strong, del, mark, code, link, img, math, wiki, fn_, xref, attrspan,
    // the rest
    mk, lm, html, url, info, attr, ent, callout, bu, ol, tk, tkx, fnl, cm, xt,
    // syntax highlighting in fenced code, one per zmd highlight kind
    hl_c, hl_s, hl_n, hl_k, hl_o, hl_t, hl_f, hl_m, hl_v, hl_g, hl_a, hl_i, hl_d,

    fn isEl(c: Cls) bool {
        return @intFromEnum(c) <= @intFromEnum(Cls.attrspan);
    }
    fn tag(c: Cls) []const u8 {
        return switch (c) {
            .em => "el em",
            .strong => "el strong",
            .del => "el del",
            .mark => "el mark",
            .code => "el code",
            .link => "el link",
            .img => "el img",
            .math => "el math",
            .wiki => "el wiki",
            .fn_ => "el fn",
            .xref => "el xref",
            .attrspan => "el aspan",
            .tkx => "tk x",
            .hl_c => "hl-c",
            .hl_s => "hl-s",
            .hl_n => "hl-n",
            .hl_k => "hl-k",
            .hl_o => "hl-o",
            .hl_t => "hl-t",
            .hl_f => "hl-f",
            .hl_m => "hl-m",
            .hl_v => "hl-v",
            .hl_g => "hl-g",
            .hl_a => "hl-a",
            .hl_i => "hl-i",
            .hl_d => "hl-d",
            else => @tagName(c),
        };
    }
};

fn addSpan(s: u32, e: u32, cls: Cls) !void {
    if (e <= s) return;
    try spans.append(gpa, .{ .s = s, .e = e, .cls = cls, .ord = @intCast(spans.items.len) });
}

/// Markup around content: [outer_off, off) and [off+len, outer_end).
fn addMarkup(n: Node, cls: Cls) !void {
    const oe = n.outer_off + n.outer_len;
    if (n.off < n.outer_off or n.off + n.len > oe) return;
    try addSpan(n.outer_off, n.off, cls);
    try addSpan(n.off + n.len, oe, cls);
}

/// Per line of the segment being rendered: start byte, class bits, quote depth.
var lstarts: std.ArrayList(u32) = .empty;
var lbits: std.ArrayList(u32) = .empty;
var lq: std.ArrayList(u8) = .empty;
var list_depth: std.ArrayList(u8) = .empty;

const L = struct {
    // bits 0-2: heading level
    const cb: u32 = 1 << 3;
    const fence: u32 = 1 << 4;
    const mb: u32 = 1 << 5;
    const li: u32 = 1 << 6;
    const tb: u32 = 1 << 7;
    const th: u32 = 1 << 8;
    const tdl: u32 = 1 << 9;
    const hr: u32 = 1 << 10;
    const fm: u32 = 1 << 11;
    const hb: u32 = 1 << 12;
    const done: u32 = 1 << 13;
    const ld: u32 = 1 << 14;
    const fd: u32 = 1 << 15;
    const dv: u32 = 1 << 16;
    const co: u32 = 1 << 17;
    /// A paragraph that is one image and nothing else: shown as a figure.
    const fg: u32 = 1 << 18;
    /// `: caption`.
    const cap: u32 = 1 << 19;
    // bits 20-22: callout kind
    /// Breaks out of the text column (`{.wide}`).
    const wide: u32 = 1 << 23;
    /// A numbered caption: a figure's, a table's.
    const fc: u32 = 1 << 24;
    const tc: u32 = 1 << 25;
    /// Inside `::: figure`.
    const fig: u32 = 1 << 26;
    /// A `{…}` line of its own (speaking for the block after it).
    const al: u32 = 1 << 27;
    const names = [_]struct { u32, []const u8 }{
        .{ cb, "cb" },     .{ fence, "fence" }, .{ mb, "mb" }, .{ li, "li" },
        .{ tb, "tb" },     .{ th, "th" },       .{ tdl, "tdl" }, .{ hr, "hr" },
        .{ fm, "fm" },     .{ hb, "hb" },       .{ done, "done" }, .{ ld, "ld" },
        .{ fd, "fd" },     .{ dv, "dv" },       .{ co, "co" },  .{ fg, "fg" },
        .{ cap, "cap" },   .{ wide, "wide" },   .{ fc, "fc" },  .{ tc, "tc" },
        .{ fig, "fig" },   .{ al, "al" },
    };
};

fn lineOf(b: u32) usize {
    const ls = lstarts.items;
    var lo: usize = 0;
    var hi: usize = ls.len;
    while (lo < hi) {
        const mid = (lo + hi) / 2;
        if (ls[mid] <= b) lo = mid + 1 else hi = mid;
    }
    return if (lo == 0) 0 else lo - 1;
}

/// OR `bits` into the lines that bytes [from, to) touch.
fn markLines(from: u32, to: u32, bits: u32) void {
    if (lstarts.items.len == 0) return;
    const l0 = lineOf(from);
    const l1 = lineOf(if (to > from) to - 1 else from);
    for (lbits.items[l0 .. l1 + 1]) |*b| b.* |= bits;
}

// ---- figures and captions ----
//
// mdpad's own reading of zmd's `attributes`, `divs` and `deflists` nodes
// (papra's layout, not an exporter's): a paragraph holding one image is a
// figure, centred; `: text` after it, after a table or inside `::: figure`
// is its caption, numbered; `.wide` (on the image, the caption, a `{…}`
// line before, or the figure) lets it break out of the text column.

/// The image a paragraph holds and nothing else, if that is what it holds.
fn loneImage(i: u32) ?u32 {
    const ns = nodes();
    const s = src();
    if (ns[i].kind != .paragraph) return null;
    var c: u32 = i + 1;
    if (c >= ns.len or ns[c].parent != i) return null;
    var img: ?u32 = null;
    while (c != none and c < ns.len) : (c = ns[c].next) switch (ns[c].kind) {
        .image => {
            if (img != null) return null;
            img = c;
        },
        .soft_break, .hard_break => {},
        .text => if (std.mem.trim(u8, s[ns[c].off..][0..ns[c].len], " \t").len > 0) return null,
        else => return null,
    };
    return img;
}

/// `{…}` written right after an image: `![a](u){.wide width=480}`.
fn imageAttrs(s: []const u8, from: u32, to: u32) []const u8 {
    const o = s[from..to];
    if (o.len < 2 or o[o.len - 1] != '}') return "";
    const k = std.mem.lastIndexOfScalar(u8, o, '{') orelse return "";
    if (k == 0 or (o[k - 1] != ')' and o[k - 1] != ']')) return "";
    return o[k..];
}

fn hasWide(attrs: []const u8) bool {
    var i: usize = 0;
    while (std.mem.indexOfPos(u8, attrs, i, ".wide")) |k| : (i = k + 1) {
        const e = k + 5;
        if (e == attrs.len or attrs[e] == ' ' or attrs[e] == '}' or attrs[e] == '-' or attrs[e] == '\t') return true;
    }
    return false;
}

fn isFigureDiv(i: u32) bool {
    const n = nodes()[i];
    if (n.kind != .div) return false;
    const info = src()[n.aux_off..][0 .. n.aux_len];
    return std.mem.startsWith(u8, info, "figure") and (info.len == 6 or info[6] == ' ' or info[6] == '{' or info[6] == '\t');
}

/// The `{…}` of top-level block `k`'s neighbours that speak for it: a
/// caption after it, an attribute line before it.
fn neighbourWide(k: i64) bool {
    const bl = blocks.items;
    const ns = nodes();
    const s = src();
    if (k < 0) return false;
    const ku: usize = @intCast(k);
    if (ku + 1 < bl.len) {
        const nx = ns[bl[ku + 1]];
        if (nx.kind == .caption and hasWide(s[nx.aux_off..][0..nx.aux_len])) return true;
    }
    if (ku > 0) {
        const pv_ = ns[bl[ku - 1]];
        if (pv_.kind == .attributes and hasWide(s[pv_.outer_off..][0..pv_.outer_len])) return true;
    }
    return false;
}

/// Set by `computeLines`: the segment's table breaks out.
var table_wide = false;

/// `#id` in a `{…}`, or "".
fn idOf(attrs: []const u8) []const u8 {
    var i: usize = 0;
    while (std.mem.indexOfScalarPos(u8, attrs, i, '#')) |k| : (i = k + 1) {
        if (k > 0 and attrs[k - 1] != ' ' and attrs[k - 1] != '{' and attrs[k - 1] != '\t') continue;
        var e = k + 1;
        while (e < attrs.len and attrs[e] != ' ' and attrs[e] != '}' and attrs[e] != '\t' and attrs[e] != '"') e += 1;
        if (e > k + 1) return attrs[k + 1 .. e];
    }
    return "";
}

/// The `{…}` line before top-level block `k`, or "".
fn attrLineBefore(k: i64) []const u8 {
    if (k < 1) return "";
    const n = nodes()[blocks.items[@intCast(k - 1)]];
    return if (n.kind == .attributes) src()[n.outer_off..][0..n.outer_len] else "";
}

/// Lines of the segment being rendered that cross-references can name: a
/// numbered caption (the id of what it captions) or a heading with a
/// `{#id}`. Written as `data-id`.
const CapId = struct { line: usize, id: []const u8 };
var cap_ids: std.ArrayList(CapId) = .empty;
/// Set by `computeLines`: the id of the segment's display equation (from a
/// `{#…}` line before it or its caption's), numbered by the editor.
var eq_id: []const u8 = "";

fn computeLines(sg: Seg, last: bool) !void {
    const s = src();
    table_wide = false;
    eq_id = "";
    cap_ids.clearRetainingCapacity();
    lstarts.clearRetainingCapacity();
    if (sg.e > sg.s or last) try lstarts.append(gpa, sg.s);
    var i = sg.s;
    while (i < sg.e) : (i += 1) {
        if (s[i] == '\n' and (i + 1 < sg.e or last)) try lstarts.append(gpa, i + 1);
    }
    const n = lstarts.items.len;
    try lbits.resize(gpa, n);
    try lq.resize(gpa, n);
    try list_depth.resize(gpa, n);
    @memset(lbits.items, 0);
    @memset(lq.items, 0);
    @memset(list_depth.items, 0);
    if (n == 0) return;

    const ns = nodes();
    var k = sg.n0;
    while (k < sg.n1) : (k += 1) {
        const nd = ns[k];
        const oe = nd.outer_off + nd.outer_len;
        switch (nd.kind) {
            .heading => {
                markLines(nd.outer_off, oe, @min(@max(nd.flags & 7, 1), 6));
                const id = idOf(s[nd.aux_off..][0..nd.aux_len]);
                if (id.len > 0) try cap_ids.append(gpa, .{ .line = lineOf(nd.outer_off), .id = id });
            },
            .code_block, .math_block => {
                markLines(nd.outer_off, oe, if (nd.kind == .code_block) L.cb else L.mb);
                if (nd.kind == .code_block and nd.flags & 1 == 0) continue; // indented: no fences
                const first = k + 1;
                if (first < sg.n1 and ns[first].parent == k) {
                    var lst = first;
                    while (ns[lst].next != none and ns[lst].next < sg.n1) lst = ns[lst].next;
                    const c0 = lineOf(ns[first].outer_off);
                    const c1 = lineOf(ns[lst].outer_off);
                    const l0 = lineOf(nd.outer_off);
                    const l1 = lineOf(if (oe > nd.outer_off) oe - 1 else oe);
                    var l = l0;
                    while (l <= l1) : (l += 1) {
                        if (l < c0 or l > c1) lbits.items[l] |= L.fence;
                    }
                } else markLines(nd.outer_off, oe, L.fence);
            },
            .block_quote => {
                const l0 = lineOf(nd.outer_off);
                const l1 = lineOf(if (oe > nd.outer_off) oe - 1 else oe);
                for (lq.items[l0 .. l1 + 1]) |*d| d.* +|= 1;
                if (nd.flags != 0) markLines(nd.outer_off, oe, L.co | (@as(u32, @min(nd.flags, 7)) << 20));
            },
            .list_item => {
                markLines(nd.outer_off, oe, L.li);
                const l0 = lineOf(nd.outer_off);
                const l1 = lineOf(if (oe > nd.outer_off) oe - 1 else oe);
                for (list_depth.items[l0 .. l1 + 1]) |*depth| depth.* +|= 1;
                if (nd.flags & 3 == 3) lbits.items[lineOf(nd.outer_off)] |= L.done;
            },
            .table => {
                markLines(nd.outer_off, oe, L.tb);
                const first = k + 1;
                if (first < sg.n1 and ns[first].parent == k and ns[first].flags & 1 != 0) {
                    const hl = lineOf(ns[first].outer_off);
                    lbits.items[hl] |= L.th;
                    if (hl + 1 < n) lbits.items[hl + 1] |= L.tdl;
                }
            },
            .thematic_break => markLines(nd.outer_off, oe, L.hr),
            .frontmatter => markLines(nd.outer_off, oe, L.fm),
            .html_block => markLines(nd.outer_off, oe, L.hb),
            .link_def => markLines(nd.outer_off, oe, L.ld),
            .footnote_def => markLines(nd.outer_off, @min(oe, lineEnd(s, nd.outer_off)), L.fd),
            .div => markLines(nd.outer_off, oe, L.dv | if (isFigureDiv(k)) L.fig else 0),
            .attributes => markLines(nd.outer_off, oe, L.al),
            .paragraph => {
                const p = nd.parent;
                const top = p == 0 or p == none;
                const in_fig = !top and isFigureDiv(p);
                if (!top and !in_fig) continue;
                const img = loneImage(k) orelse continue;
                const im = ns[img];
                var wide = hasWide(imageAttrs(s, im.outer_off, im.outer_off + im.outer_len));
                if (in_fig) wide = wide or hasWide(s[ns[p].aux_off..][0..ns[p].aux_len]);
                if (top) wide = wide or neighbourWide(blockAtOrBefore(blocks.items, k));
                markLines(nd.outer_off, oe, L.fg | if (wide) L.wide else 0);
            },
            .caption => {
                var bits = L.cap;
                const p = nd.parent;
                // The id: the caption's own `{#…}`, else what it captions'.
                var id = idOf(s[nd.aux_off..][0..nd.aux_len]);
                if (p != 0 and p != none) {
                    if (isFigureDiv(p)) {
                        bits |= L.fc;
                        if (id.len == 0) id = idOf(s[ns[p].aux_off..][0..ns[p].aux_len]);
                    }
                } else {
                    const bk = blockAtOrBefore(blocks.items, k);
                    if (bk > 0) {
                        const prev = blocks.items[@intCast(bk - 1)];
                        if (ns[prev].kind == .table) {
                            bits |= L.tc;
                        } else if (loneImage(prev)) |img| {
                            bits |= L.fc;
                            if (id.len == 0) id = idOf(imageAttrs(s, ns[img].outer_off, ns[img].outer_off + ns[img].outer_len));
                        }
                        if (bits & (L.fc | L.tc) != 0 and id.len == 0) id = idOf(attrLineBefore(bk - 1));
                    }
                }
                markLines(nd.outer_off, oe, bits);
                if (bits & (L.fc | L.tc) != 0 and id.len > 0) try cap_ids.append(gpa, .{ .line = lineOf(nd.outer_off), .id = id });
            },
            else => {},
        }
        if (nd.kind == .table and k == sg.n0) table_wide = neighbourWide(blockAtOrBefore(blocks.items, k));
        if (nd.kind == .math_block and k == sg.n0) {
            const bk = blockAtOrBefore(blocks.items, k);
            eq_id = idOf(attrLineBefore(bk));
            if (eq_id.len == 0 and bk >= 0 and @as(usize, @intCast(bk)) + 1 < blocks.items.len) {
                const nx = ns[blocks.items[@intCast(bk + 1)]];
                if (nx.kind == .caption) eq_id = idOf(s[nx.aux_off..][0..nx.aux_len]);
            }
        }
    }
}

fn collectLive(sg: Seg) !void {
    spans.clearRetainingCapacity();
    const ns = nodes();
    const s = src();
    var i = sg.n0;
    while (i < sg.n1) : (i += 1) {
        const n = ns[i];
        const oe = n.outer_off + n.outer_len;
        switch (n.kind) {
            .heading => try addMarkup(n, .lm),
            .xref => {
                if (oe <= n.outer_off) continue;
                try spans.append(gpa, .{ .s = n.outer_off, .e = oe, .cls = .xref, .ord = @intCast(spans.items.len) });
                try addMarkup(n, .mk);
                // The id(s), which the editor looks up (see `number` in editor.ts).
                try addSpan(n.off, n.off + n.len, .xt);
            },
            .emph, .strong, .strikethrough, .highlight, .code_span, .math_span, .wikilink, .footnote_ref, .autolink, .link, .image, .span => {
                const cls: Cls = switch (n.kind) {
                    .emph => .em,
                    .strong => .strong,
                    .strikethrough => .del,
                    .highlight => .mark,
                    .code_span => .code,
                    .math_span => .math,
                    .wikilink => .wiki,
                    .footnote_ref => .fn_,
                    .image => .img,
                    .span => .attrspan,
                    else => .link,
                };
                if (oe <= n.outer_off) continue;
                try spans.append(gpa, .{ .s = n.outer_off, .e = oe, .cls = cls, .ord = @intCast(spans.items.len), .aux_s = n.aux_off, .aux_e = n.aux_off + n.aux_len });
                try addMarkup(n, .mk);
                if (n.kind == .link or n.kind == .image) try addSpan(n.aux_off, n.aux_off + n.aux_len, .url);
                if (n.kind == .span) try addSpan(n.aux_off, n.aux_off + n.aux_len, .attr);
            },
            .code_block => {
                try addSpan(n.aux_off, n.aux_off + n.aux_len, .info);
                if (n.flags & 1 != 0) try highlightCode(i, sg.n1);
            },
            .html_inline => try addSpan(n.outer_off, oe, .html),
            .thematic_break => try addSpan(n.outer_off, @min(oe, lineEnd(s, n.outer_off)), .lm),
            .entity => try addSpan(n.outer_off, oe, .ent),
            .hard_break => try addSpan(n.outer_off, @min(oe, lineEnd(s, n.outer_off)), .lm),
            .block_quote => {
                try quoteMarkers(s, n.outer_off, oe);
                if (n.flags != 0) {
                    try calloutMarker(s, n.outer_off, oe);
                    try addSpan(n.aux_off, n.aux_off + n.aux_len, .callout);
                }
            },
            .list_item => {
                const first = i + 1;
                const marker_end = if (first < sg.n1 and ns[first].parent == i)
                    @min(ns[first].outer_off, ns[first].off)
                else
                    lineEnd(s, n.outer_off);
                const task = n.flags & 1 != 0 and n.aux_len > 0;
                const bullet = n.outer_off < s.len and (s[n.outer_off] == '-' or s[n.outer_off] == '*' or s[n.outer_off] == '+');
                const m_end = if (task) @min(n.aux_off, marker_end) else marker_end;
                try addSpan(n.outer_off, m_end, if (bullet) .bu else .ol);
                if (task) try addSpan(n.aux_off, n.aux_off + n.aux_len, if (n.flags & 2 != 0) .tkx else .tk);
            },
            .link_def => {
                try addSpan(n.off, n.off + n.len, .link);
                try addSpan(n.aux_off, n.aux_off + n.aux_len, .url);
            },
            .footnote_def => {
                const first = i + 1;
                const end = if (first < sg.n1 and ns[first].parent == i) ns[first].outer_off else lineEnd(s, n.outer_off);
                // `[^label]: `: the brackets are line markup, so off the
                // caret's line only the label shows (drawn as a reference).
                const lab = n.outer_off + 2;
                var close = lab;
                while (close < end and s[close] != ']') close += 1;
                if (close < end and end - n.outer_off >= 4 and s[n.outer_off] == '[' and s[n.outer_off + 1] == '^') {
                    try addSpan(n.outer_off, lab, .lm);
                    try addSpan(lab, close, .fnl);
                    try addSpan(close, end, .lm);
                } else try addSpan(n.outer_off, end, .fnl);
            },
            .div => {
                try addSpan(n.outer_off, lineEnd(s, n.outer_off), .lm);
                const ls = lineStart(s, if (oe > 0) oe - 1 else 0);
                if (ls > n.outer_off) {
                    const lst = std.mem.trim(u8, s[ls..oe], " \t\r\n");
                    if (lst.len >= 3 and std.mem.allEqual(u8, lst, ':')) try addSpan(ls, oe, .lm);
                }
            },
            .attributes => try addSpan(n.outer_off, oe, .attr),
            .caption => {
                try addSpan(n.outer_off, n.off, .lm);
                if (n.aux_len > 0) try addSpan(n.aux_off, n.aux_off + n.aux_len, .attr);
            },
            .def_term => if (n.aux_len > 0) try addSpan(n.aux_off, n.aux_off + n.aux_len, .attr),
            .paragraph => if (n.aux_len > 0) try addSpan(n.aux_off, n.aux_off + n.aux_len, .attr),
            else => {},
        }
    }
    std.mem.sort(Span, spans.items, {}, struct {
        fn lt(_: void, x: Span, y: Span) bool {
            if (x.s != y.s) return x.s < y.s;
            if (x.e != y.e) return x.e > y.e;
            return x.ord < y.ord;
        }
    }.lt);
}

// ---- syntax highlighting ----
//
// A fenced block's code goes through zmd's highlighter as the text it
// stands for (its lines, each with the indent the block took off, joined by
// newlines); the tokens come back as spans over the source.

var hl_arena = std.heap.ArenaAllocator.init(gpa);
var hl_text: std.ArrayList(u8) = .empty;
/// Per code line: where it starts in `hl_text` (indent included), its
/// removed indent and its source range.
const CodeLine = struct { at: u32, indent: u32, off: u32, len: u32 };
var hl_lines: std.ArrayList(CodeLine) = .empty;

/// The fence's language: its info string up to a space or `{` (zmd's codeLang).
fn codeLang(n: Node) []const u8 {
    const info = std.mem.trim(u8, src()[n.aux_off..][0..n.aux_len], " \t");
    return info[0 .. std.mem.indexOfAny(u8, info, " \t{") orelse info.len];
}

fn highlightCode(k: u32, end: u32) !void {
    const ns = nodes();
    const s = src();
    const lang = codeLang(ns[k]);
    if (lang.len == 0 or !zmd.exporters.highlight.known(lang)) return;
    hl_text.clearRetainingCapacity();
    hl_lines.clearRetainingCapacity();
    var c = k + 1;
    if (c >= end or ns[c].parent != k) return;
    while (true) {
        const x = ns[c];
        try hl_lines.append(gpa, .{ .at = @intCast(hl_text.items.len), .indent = x.flags, .off = x.off, .len = x.len });
        try hl_text.appendNTimes(gpa, ' ', x.flags);
        try hl_text.appendSlice(gpa, s[x.off..][0..x.len]);
        try hl_text.append(gpa, '\n');
        if (x.next == none or x.next >= end) break;
        c = x.next;
    }
    _ = hl_arena.reset(.retain_capacity);
    const toks = (zmd.exporters.highlight.tokens(hl_arena.allocator(), lang, hl_text.items) catch return) orelse return;
    var li: usize = 0;
    for (toks) |t| {
        while (li + 1 < hl_lines.items.len and hl_lines.items[li + 1].at <= t.start) li += 1;
        const a = codeToSrc(&li, @intCast(t.start));
        var lj = li;
        const b = codeToSrc(&lj, @intCast(t.end));
        try addSpan(a, b, hlCls(t.kind));
    }
}

/// A position in `hl_text` to a source offset; `li` is a line at or before it.
fn codeToSrc(li: *usize, p: u32) u32 {
    const ls = hl_lines.items;
    while (li.* + 1 < ls.len and ls[li.* + 1].at <= p) li.* += 1;
    const l = ls[li.*];
    const into = p - l.at;
    if (into <= l.indent) return l.off;
    return l.off + @min(into - l.indent, l.len);
}

fn hlCls(k: zmd.exporters.highlight.Kind) Cls {
    return switch (k) {
        .comment => .hl_c,
        .string => .hl_s,
        .number => .hl_n,
        .keyword => .hl_k,
        .constant => .hl_o,
        .type => .hl_t,
        .function => .hl_f,
        .meta => .hl_m,
        .variable => .hl_v,
        .tag => .hl_g,
        .attr => .hl_a,
        .inserted => .hl_i,
        .deleted => .hl_d,
    };
}

fn lineStart(s: []const u8, at: u32) u32 {
    var i = @min(at, @as(u32, @intCast(s.len)));
    while (i > 0 and s[i - 1] != '\n') i -= 1;
    return i;
}

fn lineEnd(s: []const u8, at: u32) u32 {
    var i = @min(at, @as(u32, @intCast(s.len)));
    while (i < s.len and s[i] != '\n') i += 1;
    return i;
}

fn quoteMarkers(s: []const u8, from: u32, to: u32) !void {
    var ls = from;
    while (ls < to) {
        var i = ls;
        var sp: u32 = 0;
        while (i < to and s[i] == ' ' and sp < 3) : (sp += 1) i += 1;
        var end = ls;
        while (i < to and s[i] == '>') {
            i += 1;
            if (i < to and s[i] == ' ') i += 1;
            end = i;
            while (i < to and s[i] == ' ') i += 1;
        }
        if (end > ls) try addSpan(ls, end, .lm);
        ls = lineEnd(s, ls) + 1;
    }
}

/// `[!TIP]` on a callout's first line (drawn as a label off the caret).
fn calloutMarker(s: []const u8, from: u32, to: u32) !void {
    var i = from;
    while (i < to and (s[i] == ' ' or s[i] == '>')) i += 1;
    if (i + 2 >= to or s[i] != '[' or s[i + 1] != '!') return;
    var j = i + 2;
    while (j < to and s[j] != ']' and s[j] != '\n') j += 1;
    if (j < to and s[j] == ']') try addSpan(i, j + 1, .cm);
}

const Open = struct { sp: u32, end: u32, a: u32, b: u32 };
var ostack: std.ArrayList(Open) = .empty;

/// Streams one segment's lines into `out`.
const Writer = struct {
    sg: Seg,
    pos: u32,
    units: u32 = 0,
    line: usize = 0,
    open: bool = false,
    has_text: bool = false,
    /// Next entry of `pads`.
    pi: usize = 0,

    fn openLine(w: *Writer) !void {
        try out.appendSlice(gpa, "<div class=\"ln");
        const b = lstarts.items[w.line];
        if (b >= w.sg.e or src()[b] == '\n') try out.appendSlice(gpa, " bl");
        const bits = lbits.items[w.line];
        if (bits & 7 != 0) {
            try out.appendSlice(gpa, " h");
            try out.append(gpa, '0' + @as(u8, @intCast(bits & 7)));
        }
        for (L.names) |nm| if (bits & nm[0] != 0) {
            try out.append(gpa, ' ');
            try out.appendSlice(gpa, nm[1]);
        };
        if (bits & L.co != 0) {
            try out.appendSlice(gpa, " c");
            try out.append(gpa, '0' + @as(u8, @intCast((bits >> 20) & 7)));
        }
        const q = lq.items[w.line];
        if (q > 0) {
            try out.appendSlice(gpa, " q q");
            try out.append(gpa, '0' + @as(u8, @min(q, 3)));
        }
        for (cap_ids.items) |c| if (c.line == w.line) {
            try out.appendSlice(gpa, "\" data-id=\"");
            try attrText(c.id);
            break;
        };
        try out.print(gpa, "\" data-o=\"{d}\"", .{w.units});
        const depth = list_depth.items[w.line];
        if (depth > 0) try out.print(gpa, " data-list-depth=\"{d}\" data-list-style=\"{d}\" style=\"--list-level:{d}\"", .{ depth, (depth - 1) % 3, @min(depth - 1, 6) });
        try out.append(gpa, '>');
        w.open = true;
        w.has_text = false;
        for (ostack.items) |o| try openTag(o);
    }

    fn closeLine(w: *Writer) !void {
        var k = ostack.items.len;
        while (k > 0) : (k -= 1) try out.appendSlice(gpa, "</span>");
        if (!w.has_text) try out.appendSlice(gpa, "<br>");
        try out.appendSlice(gpa, "</div>");
        w.open = false;
    }

    /// Emit text up to byte `end`, breaking lines at newlines and putting
    /// table padding where it goes.
    fn textTo(w: *Writer, end: u32) !void {
        const s = src();
        while (true) {
            while (w.pi < pads.items.len and pads.items[w.pi].pos <= w.pos) : (w.pi += 1) {
                const pd = pads.items[w.pi];
                if (pd.pos == w.pos and w.open) try out.print(gpa, "<span class=\"w tp\" contenteditable=\"false\" style=\"width:{d}ch\"></span>", .{pd.n});
            }
            if (w.pos >= end) break;
            const nl = std.mem.indexOfScalarPos(u8, s[0..end], w.pos, '\n');
            var stop = nl orelse end;
            if (w.pi < pads.items.len and pads.items[w.pi].pos < stop) stop = pads.items[w.pi].pos;
            if (stop > w.pos) {
                w.units += try text(s[w.pos..stop]);
                w.has_text = true;
            }
            w.pos = stop;
            if (nl != null and stop == nl.?) {
                if (w.open) try w.closeLine();
                w.units += 1;
                w.pos += 1;
                w.line += 1;
                if (w.line < lstarts.items.len) try w.openLine();
            }
        }
    }
};

// ---- table alignment ----
//
// A table's source lines are padded so their pipes line up: after each
// cell, a spacer (a widget, not text) as wide as the column's widest cell
// minus this one, in `ch` of the monospace table font. The text itself is
// never changed.

const Pad = struct { pos: u32, n: u32 };
var pads: std.ArrayList(Pad) = .empty;
var colw: std.ArrayList(u32) = .empty;

/// Calls `f(ctx, column, slot_start, pipe_pos)` for each cell of the line
/// [ls, le) that ends in a pipe.
fn cells(s: []const u8, ls: u32, le: u32, ctx: anytype, comptime f: fn (@TypeOf(ctx), usize, u32, u32) anyerror!void) !void {
    var i = ls;
    while (i < le and (s[i] == ' ' or s[i] == '\t')) i += 1;
    var start = ls;
    if (i < le and s[i] == '|') {
        i += 1;
        start = i;
    }
    var col: usize = 0;
    var tick: u32 = 0; // open code span's backtick run, 0 if none
    while (i < le) {
        const c = s[i];
        if (c == '\\') {
            i += 2;
            continue;
        }
        if (c == '`') {
            var j = i;
            while (j < le and s[j] == '`') j += 1;
            const run = j - i;
            if (tick == 0) tick = run else if (tick == run) tick = 0;
            i = j;
            continue;
        }
        if (c == '|' and tick == 0) {
            try f(ctx, col, start, i);
            col += 1;
            start = i + 1;
        }
        i += 1;
    }
}

fn width(t: []const u8) u32 {
    var n: u32 = 0;
    for (t) |c| {
        if (c & 0xC0 != 0x80) n += 1;
    }
    return n;
}

fn tablePads(sg: Seg) !void {
    pads.clearRetainingCapacity();
    colw.clearRetainingCapacity();
    const s = src();
    const t = nodes()[sg.n0];
    const end = @min(t.outer_off + t.outer_len, sg.e);
    const Ctx = struct {
        s: []const u8,
        fn measure(c: @This(), col: usize, a: u32, b: u32) !void {
            while (colw.items.len <= col) try colw.append(gpa, 0);
            colw.items[col] = @max(colw.items[col], width(c.s[a..b]));
        }
        fn pad(c: @This(), col: usize, a: u32, b: u32) !void {
            const n = colw.items[col] - width(c.s[a..b]);
            if (n > 0) try pads.append(gpa, .{ .pos = b, .n = n });
        }
    };
    const ctx = Ctx{ .s = s };
    var pass: u8 = 0;
    while (pass < 2) : (pass += 1) {
        var ls = lineStart(s, t.outer_off);
        while (ls < end) {
            const le = lineEnd(s, ls);
            if (pass == 0) try cells(s, ls, @min(le, end), ctx, Ctx.measure) else try cells(s, ls, @min(le, end), ctx, Ctx.pad);
            ls = le + 1;
        }
    }
}

fn openTag(o: Open) !void {
    const sp = spans.items[o.sp];
    try out.appendSlice(gpa, "<span class=\"");
    try out.appendSlice(gpa, sp.cls.tag());
    if (sp.cls.isEl()) {
        try out.print(gpa, "\" data-a=\"{d}\" data-b=\"{d}\">", .{ o.a, o.b });
    } else try out.appendSlice(gpa, "\">");
}

fn u16Len(t: []const u8) u32 {
    var u: u32 = 0;
    for (t) |c| {
        if (c & 0xC0 != 0x80) u += 1;
        if (c >= 0xF0) u += 1;
    }
    return u;
}

fn attrText(t: []const u8) !void {
    for (t) |c| switch (c) {
        '&' => try out.appendSlice(gpa, "&amp;"),
        '"' => try out.appendSlice(gpa, "&quot;"),
        '<' => try out.appendSlice(gpa, "&lt;"),
        '>' => try out.appendSlice(gpa, "&gt;"),
        '\n' => try out.append(gpa, ' '),
        else => try out.append(gpa, c),
    };
}

/// `width=480`, `width=60%` in an image's `{…}`: as a CSS length, or "".
fn widthOf(attrs: []const u8) []const u8 {
    const k = std.mem.indexOf(u8, attrs, "width=") orelse return "";
    if (k > 0 and attrs[k - 1] != ' ' and attrs[k - 1] != '{') return "";
    var e = k + 6;
    while (e < attrs.len and (std.ascii.isDigit(attrs[e]) or attrs[e] == '.')) e += 1;
    if (e == k + 6) return "";
    if (e < attrs.len and attrs[e] == '%') e += 1 else if (e + 2 <= attrs.len and std.mem.eql(u8, attrs[e .. e + 2], "px")) e += 2;
    if (e < attrs.len and attrs[e] != ' ' and attrs[e] != '}') return "";
    return attrs[k + 6 .. e];
}

/// An image's rendered form, after its source. An `img:` URL names an
/// image kept in the browser; the editor fills in its address.
fn imageWidget(sp: Span) !void {
    const s = src();
    if (sp.aux_e <= sp.aux_s or sp.aux_e > s.len) return;
    const url = s[sp.aux_s..sp.aux_e];
    try out.appendSlice(gpa, "<span class=\"w iw\" contenteditable=\"false\"><img loading=\"lazy\" alt=\"");
    // The alt text: between `![` and `](`.
    if (sp.s + 2 <= sp.aux_s and sp.aux_s >= 2) {
        const inner = s[sp.s + 2 .. sp.aux_s];
        if (std.mem.lastIndexOf(u8, inner, "](")) |k| try attrText(inner[0..k]);
    }
    if (std.mem.startsWith(u8, url, "img:")) {
        try out.appendSlice(gpa, "\" data-img=\"");
        try attrText(url[4..]);
    } else {
        try out.appendSlice(gpa, "\" src=\"");
        try attrText(url);
    }
    try out.append(gpa, '"');
    const w = widthOf(imageAttrs(s, sp.s, sp.e));
    if (w.len > 0) {
        const unit: []const u8 = if (w[w.len - 1] == '%' or w[w.len - 1] == 'x') "" else "px";
        try out.print(gpa, " style=\"width:{s}{s}\"", .{ w, unit });
    }
    try out.appendSlice(gpa, "></span>");
}

const Live = struct { units: u32, flags: u32 };

fn live(sg: Seg, last: bool) !Live {
    try collectLive(sg);
    try computeLines(sg, last);
    ostack.clearRetainingCapacity();
    pads.clearRetainingCapacity();
    var flags: u32 = 0;
    if (sg.n1 > sg.n0 and nodes()[sg.n0].kind == .table) try tablePads(sg);

    // Tables and display math also show their rendered form while the caret
    // is elsewhere (CSS swaps the two).
    if (sg.n1 > sg.n0) {
        const k = nodes()[sg.n0].kind;
        if (k == .table or k == .math_block) {
            if (k == .math_block and eq_id.len > 0) {
                try out.appendSlice(gpa, "<div class=\"w bw eq\" data-id=\"");
                try attrText(eq_id);
                try out.appendSlice(gpa, "\" contenteditable=\"false\">");
            } else try out.appendSlice(gpa, if (k == .math_block) "<div class=\"w bw\" contenteditable=\"false\">" else if (table_wide) "<div class=\"w bw t wide\" contenteditable=\"false\">" else "<div class=\"w bw t\" contenteditable=\"false\">");
            try preview(sg);
            try out.appendSlice(gpa, "</div>");
            flags |= 1;
        } else if (k == .code_block and nodes()[sg.n0].flags & 1 != 0 and std.mem.eql(u8, codeLang(nodes()[sg.n0]), "mermaid")) {
            // A diagram: its code, for the editor to draw (Mermaid).
            try out.appendSlice(gpa, "<div class=\"w bw dg\" contenteditable=\"false\"><pre class=\"mermaid\">");
            const ns = nodes();
            var c = sg.n0 + 1;
            while (c < sg.n1 and ns[c].parent == sg.n0) {
                const x = ns[c];
                try out.appendNTimes(gpa, ' ', x.flags);
                _ = try text(src()[x.off..][0..x.len]);
                try out.append(gpa, '\n');
                if (x.next == none or x.next >= sg.n1) break;
                c = x.next;
            }
            try out.appendSlice(gpa, "</pre></div>");
            flags |= 1;
        }
    }

    const s = src();
    var w = Writer{ .sg = sg, .pos = sg.s };
    if (lstarts.items.len > 0) try w.openLine();
    for (spans.items, 0..) |sp, k| {
        const start = @max(sp.s, sg.s);
        if (start >= sg.e) continue;
        try closeUntil(&w, start);
        try w.textTo(start);
        const limit = if (ostack.items.len > 0) ostack.items[ostack.items.len - 1].end else sg.e;
        const end = @min(sp.e, limit);
        if (end <= w.pos) continue;
        const o = Open{ .sp = @intCast(k), .end = end, .a = w.units, .b = w.units + u16Len(s[start..end]) };
        try ostack.append(gpa, o);
        if (w.open) try openTag(o);
    }
    try closeUntil(&w, sg.e + 1);
    try w.textTo(sg.e);
    if (w.open) try w.closeLine();
    return .{ .units = w.units, .flags = flags };
}

/// Close the open spans that end at or before `at`.
fn closeUntil(w: *Writer, at: u32) !void {
    while (ostack.items.len > 0 and ostack.items[ostack.items.len - 1].end <= at) {
        const o = ostack.items[ostack.items.len - 1];
        try w.textTo(o.end);
        _ = ostack.pop();
        if (w.open) {
            try out.appendSlice(gpa, "</span>");
            const sp = spans.items[o.sp];
            if (sp.cls == .img and o.end == sp.e) try imageWidget(sp);
            // Math renders after its source (the editor typesets it).
            if (sp.cls == .math and o.end == sp.e) try out.appendSlice(gpa, "<span class=\"w mw\" contenteditable=\"false\"></span>");
        }
    }
}

/// Append escaped text (no newlines); returns its length in UTF-16 units.
fn text(t: []const u8) !u32 {
    try out.ensureUnusedCapacity(gpa, t.len + t.len / 8 + 8);
    var units: u32 = 0;
    var run: usize = 0;
    for (t, 0..) |c, i| {
        if (c & 0xC0 != 0x80) units += 1;
        if (c >= 0xF0) units += 1;
        const rep: []const u8 = switch (c) {
            '&' => "&amp;",
            '<' => "&lt;",
            '>' => "&gt;",
            else => continue,
        };
        try out.appendSlice(gpa, t[run..i]);
        try out.appendSlice(gpa, rep);
        run = i + 1;
    }
    try out.appendSlice(gpa, t[run..]);
    return units;
}

/// Any Markdown (UTF-8 at p, n) to HTML with the document's options, into
/// `out` (a plain-text copy reads it back as text).
export fn mdp_html_of(p: ?[*]const u8, n: usize) i32 {
    out.clearRetainingCapacity();
    const t = if (p) |q| q[0..n] else "";
    var arena = std.heap.ArenaAllocator.init(gpa);
    defer arena.deinit();
    var d = zmd.doc.build(arena.allocator(), t, .{ .parse = doc.?.opts }) catch return -1;
    exportHtml(arena.allocator(), &d) catch return -1;
    return 0;
}

/// A resolved document through zmd's full HTML exporter, into `out`: code
/// coloured (`hl-*` spans), diagrams left as `<pre class="mermaid">`,
/// figures and tables numbered.
/// Headings go unnumbered (a note isn't a paper: no "Part I", no "01"); a
/// reference to one reads as its text.
fn exportHtml(a: std.mem.Allocator, d: *zmd.Doc) !void {
    for (d.nodes, 0..) |n, i| {
        if (n.kind != .heading) continue;
        d.info[i].num = "";
        const id = d.info[i].id;
        if (id.len > 0) try d.labels.put(d.a, id, try d.plainText(@intCast(i)));
    }
    const o = try zmd.exporters.html.render(a, d, .{ .highlight = true });
    try out.appendSlice(gpa, o.bytes);
}

export fn mdp_outline() i32 {
    out.clearRetainingCapacity();
    const ns = nodes();
    const s = src();
    var seg: u32 = 0;
    for (ns, 0..) |n, i| {
        while (seg < blocks.items.len and blocks.items[seg] <= i) seg += 1;
        if (n.kind != .heading) continue;
        var buf: [40]u8 = undefined;
        const head = std.fmt.bufPrint(&buf, "{d}\t{d}\t{d}\t", .{ n.flags & 7, seg, u16FromByte(n.outer_off) }) catch unreachable;
        out.appendSlice(gpa, head) catch return -1;
        // Heading text with markup stripped: the text nodes inside it.
        var j = i + 1;
        while (j < ns.len and isInside(ns, @intCast(j), @intCast(i))) : (j += 1) {
            const t = ns[j];
            if (t.kind == .text) {
                for (s[t.off..][0..t.len]) |c| out.append(gpa, if (c == '\t' or c == '\n') ' ' else c) catch return -1;
            } else if (t.kind == .soft_break) out.append(gpa, ' ') catch return -1;
        }
        out.append(gpa, '\n') catch return -1;
    }
    return 0;
}

fn isInside(ns: []const Node, j: u32, anc: u32) bool {
    var p = ns[j].parent;
    while (p != none) : (p = ns[p].parent) {
        if (p == anc) return true;
        if (p < anc) return false;
    }
    return false;
}

/// The whole document as HTML (zmd's renderer), into `out`.
export fn mdp_html() i32 {
    out.clearRetainingCapacity();
    var arena = std.heap.ArenaAllocator.init(gpa);
    defer arena.deinit();
    // The live parse, resolved as is: nothing is parsed again.
    var d = zmd.doc.resolve(arena.allocator(), src(), nodes(), .{ .parse = doc.?.opts }) catch return -1;
    exportHtml(arena.allocator(), &d) catch return -1;
    return 0;
}

/// Words and characters of the prose, markup excluded, into `result`:
/// the text nodes, joined across markup with no space in it (`**bo**ld` is
/// one word). Frontmatter and raw HTML don't count.
export fn mdp_stats() void {
    const s = src();
    const ns = nodes();
    var words: u32 = 0;
    var chars: u32 = 0;
    var in_word = false;
    var prev_end: u32 = 0;
    for (ns, 0..) |n, i| {
        const counted = switch (n.kind) {
            .text, .entity => true,
            .soft_break, .hard_break => {
                in_word = false;
                chars += 1;
                continue;
            },
            else => false,
        };
        if (!counted) continue;
        if (n.parent != none) {
            const pk = ns[n.parent].kind;
            if (pk == .frontmatter or pk == .html_block or pk == .html_inline) continue;
        }
        _ = i;
        // A gap with whitespace (or a new block) between pieces ends a word.
        if (n.off < prev_end) in_word = false else for (s[prev_end..n.off]) |c| {
            if (c == ' ' or c == '\n' or c == '\t' or c == '\r') {
                in_word = false;
                break;
            }
        }
        if (n.kind == .entity) {
            chars += 1;
            if (!in_word) words += 1;
            in_word = true;
        } else for (s[n.off..][0..n.len]) |c| {
            if (c & 0xC0 != 0x80) chars += 1;
            const space = c == ' ' or c == '\n' or c == '\t' or c == '\r';
            if (!space and !in_word) words += 1;
            in_word = !space;
        }
        prev_end = n.off + n.len;
    }
    result.words = words;
    result.lines = 0;
    result.chars = chars;
}

export fn mdp_export_file(k: [*]const u8, kn: usize, p: [*]const u8, n: usize) i32 {
    @import("export.zig").add(k[0..kn], p[0..n]) catch return -1;
    return 0;
}
export fn mdp_export(format: u32, p: [*]const u8, n: usize) i32 {
    out.clearRetainingCapacity();
    var arena = std.heap.ArenaAllocator.init(gpa);
    defer arena.deinit();
    var d = zmd.doc.resolve(arena.allocator(), src(), nodes(), .{ .parse = doc.?.opts }) catch return -1;
    const bytes = @import("export.zig").render(arena.allocator(), &d, format, p[0..n]) catch return -1;
    out.appendSlice(gpa, bytes) catch return -1;
    return 0;
}
