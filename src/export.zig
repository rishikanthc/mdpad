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
        result[i] = .{ .svg = files.get(key) orelse return error.MissingDiagram };
    }
    return result;
}
pub fn render(arena: std.mem.Allocator, d: *zmd.Doc, epub: bool, style: []const u8) ![]const u8 {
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
    if (epub and d.meta.getStr("title") == null) {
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
    if (epub) {
        var fonts: std.ArrayList(zmd.exporters.epub.File) = .empty;
        var it = files.iterator();
        while (it.next()) |entry| {
            if (std.mem.startsWith(u8, entry.key_ptr.*, "fonts/")) try fonts.append(arena, .{ .path = entry.key_ptr.*, .data = entry.value_ptr.* });
        }
        const result = try zmd.exporters.epub.render(arena, d, .{ .files = .{ .read = read }, .css = style, .fonts = fonts.items, .diagrams = dr, .highlight = true });
        return result.bytes;
    }
    const result = try zmd.exporters.typst.render(arena, d, .{ .standalone = true, .preamble = style, .diagrams = dr });
    return result.bytes;
}
