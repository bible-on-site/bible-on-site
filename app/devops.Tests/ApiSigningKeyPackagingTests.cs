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

    [Fact]
    public void ScrubPackagedApiSigningAssets_RemovesOnlyObjCredentialCopies()
    {
        KeyFile.WriteAllText("k1:source-credential");
        var appBundleCopy = _root / "obj" / "Release" / "net11.0-ios" / "ios-arm64" /
            "BibleOnSite.app" / "api-signing-key.txt";
        var payloadCopy = _root / "obj" / "Release" / "net11.0-ios" / "ios-arm64" /
            "ipa" / "Payload" / "BibleOnSite.app" / "api-signing-key.txt";
        var androidCopy = _root / "obj" / "Release" / "net11.0-android" / "android-arm64" /
            "android" / "assets" / "api-signing-key.txt";
        var publicTokenCopy = _root / "obj" / "Release" / "net11.0-ios" / "ios-arm64" /
            "BibleOnSite.app" / "mapbox-token.txt";
        foreach (var file in new[] { appBundleCopy, payloadCopy, androidCopy, publicTokenCopy })
        {
            file.Parent.CreateDirectory();
            file.WriteAllText(file.Name == "api-signing-key.txt" ? "k1:packaged-credential" : "public-token");
        }

        var removed = Build.ScrubPackagedApiSigningAssets(_root);

        Assert.Equal(3, removed);
        Assert.False(File.Exists(appBundleCopy));
        Assert.False(File.Exists(payloadCopy));
        Assert.False(File.Exists(androidCopy));
        Assert.True(File.Exists(publicTokenCopy));
        Assert.Equal("k1:source-credential", File.ReadAllText(KeyFile.ToString()).Trim());
    }
}
