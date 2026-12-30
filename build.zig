const std = @import("std");

/// `zig build` → zig-out/bin/zmd.wasm, the parser the web app (Vite, see
/// package.json) bundles.
pub fn build(b: *std.Build) void {
    const optimize = b.option(std.builtin.OptimizeMode, "optimize", "Optimization mode (default: fast)") orelse .fast;
    const target = b.resolveTargetQuery(.{
        .cpu_arch = .wasm32,
        .os_tag = .freestanding,
        .cpu_features_add = std.Target.wasm.featureSet(&.{ .simd128, .bulk_memory, .nontrapping_fptoint, .sign_ext }),
    });

    const dependency = b.dependency("zmd", .{ .target = target, .optimize = optimize });
    const prepare = b.addSystemCommand(&.{"python3"});
    prepare.addFileArg(b.path("scripts/prepare-zmd.py"));
    prepare.addDirectoryArg(dependency.path("src"));
    const patched = prepare.addOutputDirectoryArg("zmd");
    const zmd = b.createModule(.{ .root_source_file = patched.path(b, "root.zig"), .target = target, .optimize = optimize });

    const wasm = b.addExecutable(.{ .name = "zmd", .root_module = b.createModule(.{
        .root_source_file = b.path("src/wasm.zig"),
        .target = target,
        .optimize = optimize,
        .strip = optimize != .debug,
        .imports = &.{.{ .name = "zmd", .module = zmd }},
    }) });
    wasm.entry = .disabled;
    wasm.rdynamic = true;
    b.installArtifact(wasm);
}
