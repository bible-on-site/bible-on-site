using System.Globalization;
using System.Reflection;
using System.Reflection.Emit;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using System.Xml.Linq;

// A live recorder endpoint is not proof of instrumentation. Verify the actual
// build output and its matching OpenCover map before publishing either artifact.
internal static class E2eCoverageBuildValidation
{
    private const string PerekPageType = "BibleOnSite.Pages.PerekPage";
    private const string HandwrittenMethod = "OnPasukimScrolled";
    private const string GeneratedInitializer = "InitializeComponent";
    private const string HandwrittenDocumentSuffix = @"Pages\PerekPage.xaml.cs";

    internal static void Verify(string assemblyPath, string templatePath) =>
        VerifyCore(assemblyPath, templatePath, requireXamlBackedCoverage: true);

    // Startup-bridge fixtures prove the generic weave without containing the app's reader page.
    internal static void VerifyInstrumentation(string assemblyPath, string templatePath) =>
        VerifyCore(assemblyPath, templatePath, requireXamlBackedCoverage: false);

    private static void VerifyCore(string assemblyPath, string templatePath, bool requireXamlBackedCoverage)
    {
        using var stream = File.OpenRead(assemblyPath);
        using var assembly = new PEReader(stream);
        var metadata = assembly.GetMetadataReader();
        var assemblyName = metadata.GetString(metadata.GetAssemblyDefinition().Name);
        var template = XDocument.Load(templatePath);
        var modules = template.Descendants("Module")
            .Where(module => module.Element("ModuleName")?.Value == assemblyName
                && module.Descendants("SequencePoint").Any())
            .Select(module => new TemplateModule(
                module.Attribute("hash")?.Value ?? "",
                module,
                module.Descendants("File")
                    .Where(file => file.Attribute("uid") != null)
                    .ToDictionary(
                        file => file.Attribute("uid")!.Value,
                        file => file.Attribute("fullPath")?.Value ?? "",
                        StringComparer.Ordinal)))
            .Where(module => !string.IsNullOrWhiteSpace(module.Hash))
            .ToList();
        if (modules.Count == 0)
        {
            throw new InvalidOperationException(
                $"{templatePath}: no instrumented {assemblyName} module with sequence points. "
                + "An empty AltCover template cannot be published as app coverage.");
        }

        var hashes = modules.Select(module => module.Hash).ToHashSet(StringComparer.Ordinal);
        var methods = ReadMethods(assembly, metadata).ToList();
        if (!methods.SelectMany(method => method.Probes).Any(probe => hashes.Contains(probe.ModuleHash)))
        {
            throw new InvalidOperationException(
                $"{assemblyPath}: no AltCover.Recorder.Instance.Visit(string,int32) probe "
                + "matches the coverage template. A recorder reference or startup signal alone is not instrumentation.");
        }

        if (requireXamlBackedCoverage)
        {
            VerifyXamlBackedCoverage(assemblyPath, templatePath, modules, methods);
        }
    }

    private static void VerifyXamlBackedCoverage(string assemblyPath, string templatePath,
        IReadOnlyCollection<TemplateModule> modules, IReadOnlyCollection<MethodCoverage> methods)
    {
        var handwrittenPoints = modules.SelectMany(module => PerekMethods(module.Element, HandwrittenMethod)
            .SelectMany(method => method.Descendants("SequencePoint"))
            .Where(point => IsHandwrittenDocument(module.Files, point))
            .Select(point => new TemplatePoint(module.Hash, SequencePointId(point))))
            .ToList();
        if (handwrittenPoints.Count == 0)
        {
            throw new InvalidOperationException(
                $"{templatePath}: handwritten {PerekPageType}.{HandwrittenMethod} has no sequence point in "
                + "PerekPage.xaml.cs. SourceGen marks the partial type generated, so coverage filtering must not "
                + "hide handwritten XAML-backed code.");
        }

        var initializerSequencePoints = modules.SelectMany(module => PerekMethods(module.Element, GeneratedInitializer)
            .SelectMany(method => method.Descendants("SequencePoint")))
            .Count();
        if (initializerSequencePoints != 0)
        {
            throw new InvalidOperationException(
                $"{templatePath}: generated XAML initializer {PerekPageType}.{GeneratedInitializer} has "
                + $"{initializerSequencePoints} sequence point(s). Generated XAML must be excluded by source document.");
        }

        var handwrittenHashes = handwrittenPoints.Select(point => point.ModuleHash).ToHashSet(StringComparer.Ordinal);
        var handwrittenPointIds = handwrittenPoints.Select(point => point.PointId).ToHashSet();
        var handwrittenProbes = methods
            .Where(method => method.TypeName == PerekPageType && method.Name == HandwrittenMethod)
            .SelectMany(method => method.Probes)
            .ToList();
        if (!handwrittenProbes.Any(probe => handwrittenHashes.Contains(probe.ModuleHash)))
        {
            throw new InvalidOperationException(
                $"{assemblyPath}: handwritten {PerekPageType}.{HandwrittenMethod} has no AltCover probe. "
                + "A probe in another method cannot prove handwritten XAML-backed code is instrumented.");
        }
        if (!handwrittenProbes.Any(probe => handwrittenHashes.Contains(probe.ModuleHash)
                && handwrittenPointIds.Contains(probe.PointId)))
        {
            throw new InvalidOperationException(
                $"{assemblyPath}: handwritten {PerekPageType}.{HandwrittenMethod} has no matching probe for the "
                + $"handwritten PerekPage.xaml.cs sequence points in {templatePath}.");
        }

        var initializerProbes = methods
            .Where(method => method.TypeName == PerekPageType && method.Name == GeneratedInitializer)
            .SelectMany(method => method.Probes)
            .Count();
        if (initializerProbes != 0)
        {
            throw new InvalidOperationException(
                $"{assemblyPath}: generated XAML initializer {PerekPageType}.{GeneratedInitializer} has "
                + $"{initializerProbes} AltCover probe(s). Generated XAML must stay excluded from coverage instrumentation.");
        }
    }

    private static IEnumerable<XElement> PerekMethods(XElement module, string simpleName) => module
        .Descendants("Class")
        .Where(type => type.Element("FullName")?.Value == PerekPageType)
        .SelectMany(type => type.Element("Methods")?.Elements("Method") ?? Enumerable.Empty<XElement>())
        .Where(method => method.Element("Name")?.Value.Contains(
            $"{PerekPageType}::{simpleName}(", StringComparison.Ordinal) == true);

    private static bool IsHandwrittenDocument(IReadOnlyDictionary<string, string> files, XElement point)
    {
        var fileId = point.Attribute("fileid")?.Value;
        return fileId != null
            && files.TryGetValue(fileId, out var path)
            && path.Replace('/', '\\').EndsWith(HandwrittenDocumentSuffix, StringComparison.OrdinalIgnoreCase);
    }

    private static int SequencePointId(XElement point)
    {
        var value = point.Attribute("uspid")?.Value;
        if (!int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var id))
        {
            throw new InvalidDataException("An OpenCover sequence point has no integer uspid.");
        }
        return id;
    }

    private static IEnumerable<MethodCoverage> ReadMethods(PEReader assembly, MetadataReader metadata)
    {
        foreach (var handle in metadata.MethodDefinitions)
        {
            var method = metadata.GetMethodDefinition(handle);
            if (method.RelativeVirtualAddress == 0)
            {
                continue;
            }
            var il = assembly.GetMethodBody(method.RelativeVirtualAddress).GetILBytes()
                ?? throw new BadImageFormatException("An app method has no IL.");
            yield return new MethodCoverage(
                TypeName(metadata, method.GetDeclaringType()),
                metadata.GetString(method.Name),
                ReadProbes(metadata, il).ToList());
        }
    }

    private static IEnumerable<CoverageProbe> ReadProbes(MetadataReader metadata, byte[] il)
    {
        var instructions = E2eIl.Read(il);
        for (var index = 2; index < instructions.Count; index++)
        {
            var call = instructions[index];
            var module = instructions[index - 2];
            if (call.Opcode != OpCodes.Call || module.Opcode != OpCodes.Ldstr
                || !TryReadInteger(instructions[index - 1], out var pointId)
                || !IsRecorderVisit(metadata, call))
            {
                continue;
            }
            if ((module.Operand & unchecked((int)0xff000000)) != 0x70000000)
            {
                throw new BadImageFormatException("Invalid probe module string token.");
            }
            var hash = metadata.GetUserString(MetadataTokens.UserStringHandle(module.Operand & 0x00ffffff));
            yield return new CoverageProbe(hash, pointId);
        }
    }

    private static bool IsRecorderVisit(MetadataReader metadata, E2eIl.Instruction call)
    {
        var target = E2eIl.ReadMethodTarget(metadata, MetadataTokens.EntityHandle(call.Operand));
        return target.Type == "AltCover.Recorder.Instance" && target.Name == "Visit"
            && metadata.GetBlobBytes(target.Signature).SequenceEqual(new byte[] { 0, 2, 1, 14, 8 })
            && IsRecorderReference(metadata, target.Parent);
    }

    private static bool TryReadInteger(E2eIl.Instruction instruction, out int value)
    {
        if (instruction.Opcode == OpCodes.Ldc_I4_M1)
        {
            value = -1;
            return true;
        }
        if (instruction.Opcode.Value >= OpCodes.Ldc_I4_0.Value && instruction.Opcode.Value <= OpCodes.Ldc_I4_8.Value)
        {
            value = instruction.Opcode.Value - OpCodes.Ldc_I4_0.Value;
            return true;
        }
        if (instruction.Opcode == OpCodes.Ldc_I4_S || instruction.Opcode == OpCodes.Ldc_I4)
        {
            value = instruction.Operand;
            return true;
        }
        value = 0;
        return false;
    }

    private static bool IsRecorderReference(MetadataReader metadata, EntityHandle parent)
    {
        if (parent.Kind != HandleKind.TypeReference)
        {
            return false;
        }
        var scope = metadata.GetTypeReference((TypeReferenceHandle)parent).ResolutionScope;
        if (scope.Kind != HandleKind.AssemblyReference)
        {
            return false;
        }
        var reference = metadata.GetAssemblyReference((AssemblyReferenceHandle)scope);
        var token = metadata.GetBlobBytes(reference.PublicKeyOrToken);
        if ((reference.Flags & AssemblyFlags.PublicKey) != 0)
        {
            // Cecil emits the full public key; C# normally emits its token.
            var identity = new AssemblyName();
            identity.SetPublicKey(token);
            token = identity.GetPublicKeyToken() ?? [];
        }
        return metadata.GetString(reference.Name) == "AltCover.Recorder.g"
            && token.SequenceEqual(new byte[] { 0x4e, 0xbf, 0xfc, 0xaa, 0xbf, 0x10, 0xce, 0x6a });
    }

    private static string TypeName(MetadataReader metadata, TypeDefinitionHandle handle)
    {
        var type = metadata.GetTypeDefinition(handle);
        return $"{metadata.GetString(type.Namespace)}.{metadata.GetString(type.Name)}";
    }

    private sealed record TemplateModule(string Hash, XElement Element, IReadOnlyDictionary<string, string> Files);
    private sealed record TemplatePoint(string ModuleHash, int PointId);
    private sealed record MethodCoverage(string TypeName, string Name, IReadOnlyCollection<CoverageProbe> Probes);
    private readonly record struct CoverageProbe(string ModuleHash, int PointId);
}
