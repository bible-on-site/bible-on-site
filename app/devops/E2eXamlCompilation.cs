using System.Reflection.Emit;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;

// Instrumented device tests exercise the store's compiled XAML path. MAUI 11
// compiles XAML through the SourceGen inflator by default in every
// configuration; the pins keep the e2e artifact on that exact path even if a
// project file or future SDK default drifts. Incremental Hot Reload and XAML
// diagnostics stay off so their registration, tracking, source-info, and
// runtime-inflation paths cannot survive into the tested binary.
internal static class E2eXamlCompilation
{
    internal static void Configure(IDictionary<string, object> properties)
    {
        properties["MauiXamlInflator"] = "SourceGen";
        properties["MauiEnableXamlHotReload"] = "false";
        properties["EnableMauiIncrementalHotReload"] = "false";
        properties["EnableMauiXamlDiagnostics"] = "false";
    }

    internal static void VerifyPerekPage(string assemblyPath) => VerifyCompiledPage(assemblyPath,
        "BibleOnSite.Pages.PerekPage", "BibleOnSite.Controls.SharedTopBar");

    internal static void VerifyCompiledPage(string assemblyPath, string pageType, string controlType)
    {
        using var stream = File.OpenRead(assemblyPath);
        using var assembly = new PEReader(stream);
        var metadata = assembly.GetMetadataReader();
        var evidence = new List<string>();
        foreach (var type in metadata.TypeDefinitions.Select(metadata.GetTypeDefinition))
        {
            if (FullName(metadata, type.Namespace, type.Name) != pageType)
            {
                continue;
            }
            foreach (var method in type.GetMethods().Select(metadata.GetMethodDefinition))
            {
                if (metadata.GetString(method.Name) != "InitializeComponent"
                    || method.RelativeVirtualAddress == 0)
                {
                    continue;
                }
                var il = assembly.GetMethodBody(method.RelativeVirtualAddress).GetILBytes()
                    ?? throw new BadImageFormatException("InitializeComponent has no IL.");
                var targets = new List<string>();
                var runtimePaths = RuntimePaths(metadata, il, pageType);
                if (ConstructsControl(metadata, il, controlType, targets) && runtimePaths.Count == 0)
                {
                    return;
                }
                var detail = $"{il.Length} IL bytes; newobj targets: "
                    + (targets.Count == 0 ? "none" : string.Join(", ", targets));
                if (runtimePaths.Count > 0)
                {
                    detail += "; Hot Reload/XAML diagnostics/runtime-inflation paths: " + string.Join(", ", runtimePaths);
                }
                evidence.Add(detail);
            }
            break;
        }
        throw new InvalidOperationException(
            $"{assemblyPath}: {pageType}.InitializeComponent is not the production SourceGen initializer. "
            + $"It must directly construct {controlType} and contain no incremental-Hot-Reload registration or tracking, "
            + "XAML diagnostics hook, or runtime-inflation fallback. The E2E app must contain compiled XAML, "
            + "not a runtime-only InitializeComponent stub. "
            + "Observed: " + (evidence.Count == 0 ? "no initializer body" : string.Join("; ", evidence)) + ".");
    }

    internal static bool ConstructsControl(MetadataReader metadata, byte[] il, string controlType) =>
        ConstructsControl(metadata, il, controlType, null);

    private static readonly (string Type, string Method)[] ForbiddenRuntimeCalls =
    [
        ("Microsoft.Maui.Controls.Xaml.XamlComponentRegistry", "Register"),
        ("Microsoft.Maui.Controls.Xaml.XamlComponentRegistry", "RegisterResourceKeys"),
        ("Microsoft.Maui.Controls.Xaml.XamlIncrementalHotReloadHandler", "Track"),
        ("Microsoft.Maui.Controls.Xaml.Extensions", "LoadFromXaml"),
        ("Microsoft.Maui.VisualDiagnostics", "RegisterSourceInfo"),
        ("Microsoft.Maui.VisualDiagnostics", "GetSourceInfo")
    ];

    private static List<string> RuntimePaths(MetadataReader metadata, byte[] il, string pageType)
    {
        var paths = new List<string>();
        foreach (var instruction in E2eIl.Read(il)
            .Where(instruction => instruction.Opcode == OpCodes.Call || instruction.Opcode == OpCodes.Callvirt))
        {
            var target = E2eIl.ReadMethodTarget(metadata, MetadataTokens.EntityHandle(instruction.Operand));
            var forbidden = target.Type == pageType && target.Name == "InitializeComponentRuntime"
                || ForbiddenRuntimeCalls.Any(call => call.Type == target.Type && call.Method == target.Name);
            var path = $"{target.Type}.{target.Name}";
            if (forbidden && !paths.Contains(path))
            {
                paths.Add(path);
            }
        }
        return paths;
    }

    private static bool ConstructsControl(MetadataReader metadata, byte[] il, string controlType, List<string>? targets)
    {
        var constructsControl = false;
        foreach (var (handle, target) in E2eIl.Read(il)
            .Where(instruction => instruction.Opcode == OpCodes.Newobj)
            .Select(instruction => MetadataTokens.EntityHandle(instruction.Operand))
            .Select(handle => (Handle: handle, Target: E2eIl.ReadMethodTarget(metadata, handle))))
        {
            if (targets != null && targets.Count < 8)
            {
                targets.Add($"{handle.Kind} 0x{MetadataTokens.GetToken(handle):x8} -> "
                    + $"{target.Parent.Kind} 0x{MetadataTokens.GetToken(target.Parent):x8} {target.Type}::{target.Name}");
            }
            // Direct control construction is the positive compiled-XAML proof;
            // RuntimePaths separately rejects the debug-only hooks around it.
            constructsControl |= target.Name == ".ctor" && target.Type == controlType;
        }
        return constructsControl;
    }

    private static string FullName(MetadataReader metadata, StringHandle space, StringHandle name) =>
        $"{metadata.GetString(space)}.{metadata.GetString(name)}";
}
