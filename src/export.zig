//! Resources live only in the dedicated export worker's WASM instance.
const std = @import("std");
const zmd = @import("zmd");
const core = zmd.exporters.core;
const a = std.heap.wasm_allocator;
var files: std.StringHashMapUnmanaged([]const u8) = .empty;
var context: u8 = 0;

pub fn add(key: []const u8, data: []const u8) !void {
    try files.put(a, try a.dupe(u8, key), try a.dupe(u8, data));
}
fn read(_: ?*anyopaque, path: []const u8) !?[]const u8 {
    return files.get(path);
}
fn resolve(_: ?*anyopaque, kind: core.UrlKind, dest: []const u8) !core.Resolved {
    if (kind == .link) return .{ .url = dest };
    const key = try std.fmt.allocPrint(a, "url:{s}", .{dest});
    defer a.free(key);
    return .{ .url = files.get(key) orelse return error.MissingImage };
}
fn diagrams(_: *anyopaque, arena: std.mem.Allocator, items: []const core.DiagramItem) ![]const ?core.Drawn {
    const result = try arena.alloc(?core.Drawn, items.len);
    for (items, 0..) |item, i| {
        const key = try std.fmt.allocPrint(arena, "diagram:{s}", .{std.mem.trim(u8, item.src, " \r\n\t")});
        const png_key = try std.fmt.allocPrint(arena, "diagram-png:{s}", .{std.mem.trim(u8, item.src, " \r\n\t")});
        result[i] = .{ .svg = files.get(key) orelse return error.MissingDiagram, .png = files.get(png_key) orelse "" };
    }
    return result;
}
// Format IDs match the worker: 0 Typst (PDF), 1 EPUB, 2 LaTeX, 3 DOCX.
pub fn render(arena: std.mem.Allocator, d: *zmd.Doc, format: u32, style: []const u8) ![]const u8 {
    for (d.nodes, 0..) |n, i| {
        if (n.kind != .heading) continue;
        d.info[i].num = "";
        if (d.info[i].id.len > 0) try d.labels.put(d.a, d.info[i].id, try d.plainText(@intCast(i)));
    }
    for (d.toc.items) |*entry| {
        if (entry.node != zmd.none and d.nodes[entry.node].kind == .heading) {
            entry.num = "";
            entry.text = try d.plainText(entry.node);
        }
    }
    if (format == 1 and d.meta.getStr("title") == null) {
        const Value = @TypeOf(d.meta);
        d.meta = try Value.merge(arena, d.meta, .{ .map = &.{.{ .key = "title", .value = .{ .str = files.get("metadata:title") orelse "Untitled" } }} });
    }
    // Repoint only image nodes, preserving the note and all prose verbatim.
    const ns = try arena.dupe(zmd.Node, d.nodes);
    var source: std.ArrayList(u8) = .empty;
    try source.appendSlice(arena, d.src);
    for (ns) |*n| {
        if (n.kind != .image) continue;
        const mapped = try core.resolveUrl(arena, .{ .resolve = resolve }, .image, n.aux(d.src));
        n.aux_off = @intCast(source.items.len);
        n.aux_len = @intCast(mapped.url.len);
        try source.appendSlice(arena, mapped.url);
    }
    d.nodes = ns;
    d.src = source.items;
    const dr: core.DiagramRenderer = .{ .ctx = &context, .renderFn = diagrams };
    if (format == 1) {
        var fonts: std.ArrayList(zmd.exporters.epub.File) = .empty;
        var it = files.iterator();
        while (it.next()) |entry| {
            if (std.mem.startsWith(u8, entry.key_ptr.*, "fonts/")) try fonts.append(arena, .{ .path = entry.key_ptr.*, .data = entry.value_ptr.* });
        }
        const result = try zmd.exporters.epub.render(arena, d, .{ .files = .{ .read = read }, .css = style, .fonts = fonts.items, .diagrams = dr, .highlight = true });
        return result.bytes;
    }
    if (format == 2) {
        const result = try zmd.exporters.latex.render(arena, d, .{ .standalone = true, .preamble = style, .extensions = &.{.{ .block = latexDiagram }} });
        return result.bytes;
    }
    if (format == 3) {
        const Settings = struct { serif: bool, leading: f32, after: f32 };
        const settings = try std.json.parseFromSlice(Settings, arena, style, .{});
        const serif = settings.value.serif;
        const body = if (serif) "Andada Pro" else "Inclusive Sans";
        const fonts = [_]zmd.exporters.docx.Font{
            .{ .family = body, .kind = if (serif) .serif else .sans, .regular = files.get(if (serif) "fonts/AndadaPro.ttf" else "fonts/InclusiveSans.ttf"), .bold = files.get(if (serif) "fonts/AndadaPro-Bold.ttf" else "fonts/InclusiveSans-Bold.ttf"), .italic = files.get(if (serif) "fonts/AndadaPro-Italic.ttf" else "fonts/InclusiveSans-Italic.ttf"), .bold_italic = files.get(if (serif) "fonts/AndadaPro-BoldItalic.ttf" else "fonts/InclusiveSans-BoldItalic.ttf") },
            .{ .family = "Onest", .regular = files.get("fonts/Onest.ttf"), .bold = files.get("fonts/Onest-Bold.ttf") },
            .{ .family = "Geist Mono", .kind = .mono, .regular = files.get("fonts/GeistMono.ttf"), .bold = files.get("fonts/GeistMono-Bold.ttf") },
        };
        const result = try zmd.exporters.docx.render(arena, d, .{ .files = .{ .read = read }, .diagrams = dr, .fonts = &fonts, .paper = .a4, .toc = false, .theme = .{ .body_font = body, .head_font = if (serif) "Onest" else body, .mono_font = "Geist Mono", .size = 11, .leading = settings.value.leading, .after = settings.value.after, .ink = "40352E", .heading_color = "2D241F", .soft = "746B63", .muted = "746B63", .accent = "205EA6", .line = "DED8CE", .fill = "F6F3EE", .heading_sizes = .{ 23, 16, 12, 11, 11, 11 } } });
        return result.bytes;
    }
    const result = try zmd.exporters.typst.render(arena, d, .{ .standalone = true, .preamble = style, .diagrams = dr });
    return result.bytes;
}

fn latexDiagram(_: ?*anyopaque, w: *zmd.exporters.latex.Writer, i: u32) !bool {
    if (w.doc.nodes[i].kind != .code_block) return false;
    var words = std.mem.tokenizeAny(u8, w.doc.aux(i), " \t");
    if (!std.mem.eql(u8, words.next() orelse "", "mermaid")) return false;
    const key = try std.fmt.allocPrint(w.a, "diagram-path:{s}", .{std.mem.trim(u8, try w.codeText(i), " \r\n\t")});
    const path = files.get(key) orelse return error.MissingDiagram;
    try w.par();
    try w.raw("\\begin{center}\\zmdgraphic[width=\\linewidth]{");
    try w.raw(path);
    try w.raw("}\\end{center}\n");
    return true;
}
