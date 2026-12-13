using Nuke.Common.IO;
using Xunit;

public sealed class ApiSigningKeyPackagingTests : IDisposable
{
    private readonly AbsolutePath _root = AbsolutePath.Create(
        Path.Join(Path.GetTempPath(), $"api-signing-package-{Guid.NewGuid():N}"));
    private readonly string? _previousCredential = Environment.GetEnvironmentVariable("API_SIGNING_KEY");

    public ApiSigningKeyPackagingTests()
    {
        (_root / "Resources" / "Raw").CreateDirectory();
    }

    private AbsolutePath KeyFile => _root / "Resources" / "Raw" / "api-signing-key.txt";

    public void Dispose()
    {
        Environment.SetEnvironmentVariable("API_SIGNING_KEY", _previousCredential);
        _root.DeleteDirectory();
    }

    [Fact]
    public void WriteApiSigningKeyFile_PackagesTheEnvironmentCredential()
    {
        Environment.SetEnvironmentVariable("API_SIGNING_KEY", "k1:test-secret");

        Build.WriteApiSigningKeyFile(_root);

        Assert.Equal("k1:test-secret", File.ReadAllText(KeyFile.ToString()).Trim());
    }

    [Fact]
    public void WriteApiSigningKeyFile_WithoutCredential_OverwritesWithEmptyFallback()
    {
        Environment.SetEnvironmentVariable("API_SIGNING_KEY", null);
        KeyFile.WriteAllText("stale-credential");

        Build.WriteApiSigningKeyFile(_root);

        Assert.True(string.IsNullOrWhiteSpace(File.ReadAllText(KeyFile.ToString())));
    }
}
