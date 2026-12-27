using System.Reflection;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using System.Xml.Linq;
using Xunit;

public sealed class E2eCoverageBuildValidationTests
{
    private const string PerekPageType = "BibleOnSite.Pages.PerekPage";
    private const string HandwrittenDocument = @"C:\fixture\app\BibleOnSite\Pages\PerekPage.xaml.cs";
    private const string XamlDocument = @"C:\fixture\app\BibleOnSite\Pages\PerekPage.xaml";
    private const string MatchingHash = "matching-module";

    [Theory]
    [InlineData(1)]
    [InlineData(42)]
    [InlineData(2048)]
    [InlineData(int.MinValue + 2)]
    public void ActualProbeCallMatchesItsTemplateAcrossIntegerEncodings(int point)
    {
        using var fixture = new Fixture(CreateAssembly(point: point), point);
        E2eCoverageBuildValidation.Verify(fixture.AssemblyPath, fixture.TemplatePath);
    }

    [Theory]
    [InlineData("empty")]
    [InlineData("no-points")]
    [InlineData("wrong-module")]
    [InlineData("no-hash")]
    public void EmptyOrUnrelatedCoverageMapsCannotBePublished(string template)
    {
        using var fixture = new Fixture(CreateAssembly(), template: template);
        var error = Assert.Throws<InvalidOperationException>(() =>
            E2eCoverageBuildValidation.Verify(fixture.AssemblyPath, fixture.TemplatePath));
        Assert.Contains("no instrumented", error.Message);
    }

    [Theory]
    [InlineData("reference-only")]
    [InlineData("startup-only")]
    [InlineData("other-type")]
    [InlineData("other-recorder")]
    [InlineData("other-token")]
    [InlineData("other-signature")]
    [InlineData("other-hash")]
    [InlineData("token-in-constant")]
    public void ReferenceLivenessAndTokenBytesAreNotAnExecutedProbe(string form)
    {
        using var fixture = new Fixture(CreateAssembly(form));
        var error = Assert.Throws<InvalidOperationException>(() =>
            E2eCoverageBuildValidation.Verify(fixture.AssemblyPath, fixture.TemplatePath));
        Assert.Contains("no AltCover.Recorder.Instance.Visit", error.Message);
    }

    [Theory]
    [InlineData("missing-handwritten")]
    [InlineData("handwritten-in-xaml")]
    public void HandwrittenPerekCodeNeedsSequencePointsInItsHandwrittenDocument(string template)
    {
        using var fixture = new Fixture(CreateAssembly(), template: template);
        var error = Assert.Throws<InvalidOperationException>(() =>
            E2eCoverageBuildValidation.Verify(fixture.AssemblyPath, fixture.TemplatePath));

        Assert.Contains("handwritten", error.Message);
        Assert.Contains("OnPasukimScrolled", error.Message);
        Assert.Contains("PerekPage.xaml.cs", error.Message);
    }

    [Fact]
    public void AProbeInAnUnrelatedMethodCannotSubstituteForTheHandwrittenPerekProbe()
    {
        using var fixture = new Fixture(CreateAssembly("probe-in-initializer-only"));
        var error = Assert.Throws<InvalidOperationException>(() =>
            E2eCoverageBuildValidation.Verify(fixture.AssemblyPath, fixture.TemplatePath));

        Assert.Contains("handwritten", error.Message);
        Assert.Contains("probe", error.Message);
        Assert.Contains("OnPasukimScrolled", error.Message);
    }

    [Fact]
    public void TheHandwrittenProbeMustMatchAHandwrittenTemplateSequencePoint()
    {
        using var fixture = new Fixture(CreateAssembly(point: 43), point: 42);
        var error = Assert.Throws<InvalidOperationException>(() =>
            E2eCoverageBuildValidation.Verify(fixture.AssemblyPath, fixture.TemplatePath));

        Assert.Contains("matching probe", error.Message);
        Assert.Contains("OnPasukimScrolled", error.Message);
    }

    [Fact]
    public void GeneratedInitializerSequencePointsCannotBePublishedAsCoverage()
    {
        using var fixture = new Fixture(CreateAssembly(), template: "initializer-points");
        var error = Assert.Throws<InvalidOperationException>(() =>
            E2eCoverageBuildValidation.Verify(fixture.AssemblyPath, fixture.TemplatePath));

        Assert.Contains("InitializeComponent", error.Message);
        Assert.Contains("generated XAML", error.Message);
        Assert.Contains("sequence point", error.Message);
    }

    [Fact]
    public void GeneratedInitializerProvesExcludedByHavingNoProbe()
    {
        using var fixture = new Fixture(CreateAssembly("initializer-probe"));
        var error = Assert.Throws<InvalidOperationException>(() =>
            E2eCoverageBuildValidation.Verify(fixture.AssemblyPath, fixture.TemplatePath));

        Assert.Contains("InitializeComponent", error.Message);
        Assert.Contains("probe", error.Message);
        Assert.Contains("generated XAML", error.Message);
    }

    [Fact]
    public void CoverageInstrumentationExcludesGeneratedXamlByDocumentWithoutHidingPartialTypes()
    {
        var command = XDocument.Load(AppProject()).Descendants("Exec")
            .Single(exec => exec.Attribute("Command")?.Value.Contains("--visibleBranches", StringComparison.Ordinal) == true)
            .Attribute("Command")!.Value;

        Assert.DoesNotContain("-a GeneratedCodeAttribute", command);
        Assert.Contains("-f \\.xaml$", command);
        Assert.Contains("-f \\.g\\.cs$", command);
        Assert.Contains("-p Microsoft\\.Maui\\.Controls\\.SourceGen", command);
        Assert.Contains("-a CompilerGeneratedAttribute", command);
    }

    private sealed class Fixture : IDisposable
    {
        private readonly DirectoryInfo _directory = Directory.CreateTempSubdirectory("e2e-probe-proof-");
        internal string AssemblyPath { get; }
        internal string TemplatePath { get; }

        internal Fixture(byte[] image, int point = 42, string template = "valid")
        {
            AssemblyPath = Path.Join(_directory.FullName, "ProbeFixture.dll");
            TemplatePath = Path.Join(_directory.FullName, "template.opencover.xml");
            File.WriteAllBytes(AssemblyPath, image);
            CreateTemplate(template, point).Save(TemplatePath);
        }

        public void Dispose() => _directory.Delete(recursive: true);
    }

    private static XDocument CreateTemplate(string template, int point)
    {
        if (template == "empty")
        {
            return new XDocument(new XElement("CoverageSession", new XElement("Modules")));
        }

        var files = new List<XElement>
        {
            new("File", new XAttribute("uid", 1), new XAttribute("fullPath", HandwrittenDocument)),
            new("File", new XAttribute("uid", 2), new XAttribute("fullPath", XamlDocument))
        };
        var handwrittenName = $"System.Void {PerekPageType}::OnPasukimScrolled(System.Object,Microsoft.Maui.Controls.ItemsViewScrolledEventArgs)";
        var initializerName = $"System.Void {PerekPageType}::InitializeComponent()";
        var handwrittenPoints = template == "handwritten-in-xaml"
            ? Points((point, 2))
            : Points((point, 1));
        var methods = new List<XElement>
        {
            Method(handwrittenName, template == "missing-handwritten" ? [] : handwrittenPoints),
            Method(initializerName, template == "initializer-points" ? Points((4096, 2)) : [])
        };
        if (template == "missing-handwritten")
        {
            methods.Add(Method("System.Void Probe::Record()", Points((point, 1))));
        }
        if (template == "no-points")
        {
            methods.Clear();
        }

        var module = new XElement("Module",
            template == "no-hash" ? null : new XAttribute("hash", MatchingHash),
            new XElement("ModuleName", template == "wrong-module" ? "OtherAssembly" : "ProbeFixture"),
            new XElement("Files", files),
            new XElement("Classes", new XElement("Class",
                new XElement("FullName", PerekPageType),
                new XElement("Methods", methods))));
        return new XDocument(new XElement("CoverageSession", new XElement("Modules", module)));
    }

    private static XElement[] Points(params (int Id, int File)[] points) => points
        .Select(point => new XElement("SequencePoint",
            new XAttribute("uspid", point.Id), new XAttribute("fileid", point.File)))
        .ToArray();

    private static XElement Method(string name, XElement[] sequencePoints) => new("Method",
        new XElement("MetadataToken", 0),
        new XElement("Name", name),
        new XElement("SequencePoints", sequencePoints));

    // Build a real PE image, without running it. The token-in-constant case
    // deliberately embeds a call-shaped byte pattern inside an eight-byte operand.
    private static byte[] CreateAssembly(string form = "valid", int point = 42)
    {
        var metadata = new MetadataBuilder();
        metadata.AddModule(0, metadata.GetOrAddString("ProbeFixture.dll"),
            metadata.GetOrAddGuid(Guid.NewGuid()), default, default);
        metadata.AddAssembly(metadata.GetOrAddString("ProbeFixture"), new Version(1, 0), default, default, default, default);
        var runtime = metadata.AddAssemblyReference(metadata.GetOrAddString("System.Runtime"),
            new Version(10, 0), default, default, default, default);
        var objectType = metadata.AddTypeReference(runtime, metadata.GetOrAddString("System"), metadata.GetOrAddString("Object"));
        var recorder = metadata.AddAssemblyReference(metadata.GetOrAddString(form == "other-recorder" ? "OtherRecorder" : "AltCover.Recorder.g"),
            new Version(9, 0), default,
            metadata.GetOrAddBlob(new byte[] { form == "other-token" ? (byte)0 : (byte)0x4e, 0xbf, 0xfc, 0xaa, 0xbf, 0x10, 0xce, 0x6a }), default, default);
        var recorderType = metadata.AddTypeReference(recorder, metadata.GetOrAddString("AltCover.Recorder"),
            metadata.GetOrAddString(form == "other-type" ? "OtherInstance" : "Instance"));
        var target = metadata.AddMemberReference(recorderType,
            metadata.GetOrAddString(form == "startup-only" ? "MarkStartupReady" : "Visit"),
            metadata.GetOrAddBlob(form == "other-signature" ? new byte[] { 0, 2, 1, 14, 14 } : new byte[] { 0, 2, 1, 14, 8 }));
        var module = metadata.GetOrAddUserString(form == "other-hash" ? "different-build" : MatchingHash);
        metadata.AddTypeDefinition(TypeAttributes.NotPublic, default, metadata.GetOrAddString("<Module>"),
            default, MetadataTokens.FieldDefinitionHandle(1), MetadataTokens.MethodDefinitionHandle(1));
        metadata.AddTypeDefinition(TypeAttributes.Public, metadata.GetOrAddString("BibleOnSite.Pages"),
            metadata.GetOrAddString("PerekPage"), objectType, MetadataTokens.FieldDefinitionHandle(1), MetadataTokens.MethodDefinitionHandle(1));

        var bodies = new BlobBuilder();
        var bodyEncoder = new MethodBodyStreamEncoder(bodies);
        var signature = metadata.GetOrAddBlob(new byte[] { 0x20, 0, 1 });
        var noParameters = MetadataTokens.ParameterHandle(1);

        AddMethod("OnPasukimScrolled", EmitsHandwrittenProbe(form));
        AddMethod("InitializeComponent", form is "initializer-probe" or "probe-in-initializer-only");
        AddMethod("Record", false);

        var image = new BlobBuilder();
        new ManagedPEBuilder(new PEHeaderBuilder(imageCharacteristics: Characteristics.ExecutableImage | Characteristics.Dll),
            new MetadataRootBuilder(metadata), bodies, flags: CorFlags.ILOnly).Serialize(image);
        return image.ToArray();

        bool EmitsHandwrittenProbe(string value) => value is not ("reference-only" or "token-in-constant" or "probe-in-initializer-only");

        void AddMethod(string name, bool emitProbe)
        {
            var instructions = new InstructionEncoder(new BlobBuilder());
            if (form == "token-in-constant" && name == "OnPasukimScrolled")
            {
                instructions.OpCode(ILOpCode.Ldc_i8);
                instructions.CodeBuilder.WriteInt64(0x0000000a00000128);
                instructions.OpCode(ILOpCode.Pop);
            }
            else if (emitProbe)
            {
                instructions.LoadString(module);
                instructions.LoadConstantI4(point);
                instructions.Call(target);
            }
            instructions.OpCode(ILOpCode.Ret);
            var body = bodyEncoder.AddMethodBody(instructions, maxStack: 2);
            metadata.AddMethodDefinition(MethodAttributes.Public, MethodImplAttributes.IL,
                metadata.GetOrAddString(name), signature, body, noParameters);
        }
    }

    private static string AppProject()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory != null; directory = directory.Parent)
        {
            var candidate = Path.Join(directory.FullName, "BibleOnSite", "BibleOnSite.csproj");
            if (File.Exists(candidate))
            {
                return candidate;
            }
        }
        throw new FileNotFoundException("The app project is required for the coverage instrumentation contract.");
    }
}
