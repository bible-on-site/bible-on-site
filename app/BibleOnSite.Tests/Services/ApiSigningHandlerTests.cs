using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Text;
using BibleOnSite.Config;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;

namespace BibleOnSite.Tests.Services;

/// <summary>
/// The signing side of the API access-gate contract (#3066): canonicalization
/// must match the API's verifier byte for byte — asserted via a shared golden
/// vector computed independently of both implementations.
/// </summary>
public class ApiSigningHandlerTests
{
    private const string GoldenKeyId = "poc-key-1";
    // Test-only golden vector for the byte-exact HMAC assertion — never a real credential.
    private const string GoldenSecret = "poc-secret-do-not-use-in-prod"; // nosemgrep
    private const long GoldenTimestamp = 1_770_000_000;
    private const string GoldenNonce = "01ab23cd45ef";
    private const string GoldenBody = "{\"query\":\"{ starter { generatedAt } }\"}";
    private const string GoldenSignature = "2aa0b630b4708872da3f898c176abf9bc577ac0e351565443816cd7a37fd2201";

    private sealed class CaptureHandler : HttpMessageHandler
    {
        public HttpRequestMessage? Request;
        public string? Body;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Body = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
            Request = request;
            return new HttpResponseMessage(HttpStatusCode.OK);
        }
    }

    private sealed class CompressedTransportServer : IAsyncDisposable
    {
        public const string ResponseBody = "{\"data\":{\"ok\":true}}";

        private readonly HttpListener _listener = new();
        private readonly Task _serverTask;

        public CompressedTransportServer(string encoding)
        {
            using var freePort = new TcpListener(IPAddress.Loopback, 0);
            freePort.Start();
            var port = ((IPEndPoint)freePort.LocalEndpoint).Port;
            freePort.Stop();
            Url = $"http://127.0.0.1:{port}/";
            _listener.Prefixes.Add(Url);
            _listener.Start();
            _serverTask = Task.Run(() => ServeOneRequestAsync(encoding));
        }

        public string Url { get; }
        public string? AcceptEncoding { get; private set; }
        public string? Signature { get; private set; }

        public async ValueTask DisposeAsync()
        {
            _listener.Close();
            try
            {
                await _serverTask;
            }
            catch (HttpListenerException ex)
            {
                _ = ex;
            }
            catch (ObjectDisposedException ex)
            {
                _ = ex;
            }
        }

        private async Task ServeOneRequestAsync(string encoding)
        {
            var context = await _listener.GetContextAsync();
            AcceptEncoding = context.Request.Headers["Accept-Encoding"];
            Signature = context.Request.Headers[ApiSigningHandler.SignatureHeader];

            var payload = Compress(Encoding.UTF8.GetBytes(ResponseBody), encoding);
            context.Response.StatusCode = 200;
            context.Response.ContentType = "application/json";
            context.Response.Headers["Content-Encoding"] = encoding;
            context.Response.ContentLength64 = payload.Length;
            await context.Response.OutputStream.WriteAsync(payload);
            context.Response.Close();
        }

        private static byte[] Compress(byte[] body, string encoding)
        {
            using var output = new MemoryStream();
            if (encoding == "gzip")
            {
                using var stream = new GZipStream(output, CompressionMode.Compress, leaveOpen: true);
                stream.Write(body);
            }
            else
            {
                using var stream = new BrotliStream(output, CompressionMode.Compress, leaveOpen: true);
                stream.Write(body);
            }
            return output.ToArray();
        }
    }

    private static ApiSigningCredential Credential => new(GoldenKeyId, Encoding.UTF8.GetBytes(GoldenSecret));

    private static (ApiSigningHandler Signing, CaptureHandler Capture) HandlersFor(
        Func<CancellationToken, Task<ApiSigningCredential?>> resolver,
        Func<long>? clock = null,
        Func<string>? nonce = null)
    {
        var capture = new CaptureHandler();
        var signing = new ApiSigningHandler(
            resolver,
            clock ?? (() => GoldenTimestamp),
            nonce ?? (() => GoldenNonce),
            capture);
        return (signing, capture);
    }

    [Fact]
    public async Task Send_ProducesTheSharedCanonicalSignature()
    {
        var (signing, capture) = HandlersFor(_ => Task.FromResult<ApiSigningCredential?>(Credential));
        using var client = new HttpClient(signing);
        using var content = new StringContent(GoldenBody, Encoding.UTF8, "application/json");
        using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.example.test/")
        {
            Content = content
        };

        await client.SendAsync(request, TestContext.Current.CancellationToken);

        var signed = capture.Request!;
        signed.Headers.GetValues(ApiSigningHandler.KeyIdHeader).Should().Equal(GoldenKeyId);
        signed.Headers.GetValues(ApiSigningHandler.TimestampHeader).Should().Equal(GoldenTimestamp.ToString());
        signed.Headers.GetValues(ApiSigningHandler.NonceHeader).Should().Equal(GoldenNonce);
        // Must equal the API verifier's golden vector byte for byte.
        signed.Headers.GetValues(ApiSigningHandler.SignatureHeader).Should().Equal(GoldenSignature);
    }

    [Fact]
    public async Task Send_SignsAnEmptyRequestAgainstTheRootPath()
    {
        var (signing, capture) = HandlersFor(_ => Task.FromResult<ApiSigningCredential?>(Credential));
        // HttpMessageInvoker, not HttpClient: the client resolves RequestUri
        // before the handler sees it, and the null-URI canonical needs it null.
        using var invoker = new HttpMessageInvoker(signing);
        // No Content and no RequestUri: the canonical falls back to an empty
        // body hash and "/" — a second golden vector pins that contract.
        using var request = new HttpRequestMessage();

        await invoker.SendAsync(request, TestContext.Current.CancellationToken);

        var signed = capture.Request!;
        signed.Headers.GetValues(ApiSigningHandler.SignatureHeader).Should()
            .Equal("33eb155a10367b4faa12f633e4b023992d0ed3c80d324abb1b4bb74307b39cda");
        capture.Body.Should().BeNull();
    }

    [Fact]
    public async Task Send_WithoutCredential_IsAnUnsignedPassThrough()
    {
        var (signing, capture) = HandlersFor(_ => Task.FromResult<ApiSigningCredential?>(null));
        using var client = new HttpClient(signing);
        using var content = new StringContent("{}", Encoding.UTF8, "application/json");
        using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.example.test/")
        {
            Content = content
        };

        await client.SendAsync(request, TestContext.Current.CancellationToken);

        var sent = capture.Request!;
        sent.Headers.Contains(ApiSigningHandler.SignatureHeader).Should().BeFalse();
        sent.Headers.Contains(ApiSigningHandler.KeyIdHeader).Should().BeFalse();
        capture.Body.Should().Be("{}");
    }

    [Fact]
    public async Task Send_ResolvesTheCredentialOnce()
    {
        var probes = 0;
        var (signing, _) = HandlersFor(_ =>
        {
            probes++;
            return Task.FromResult<ApiSigningCredential?>(Credential);
        });
        using var client = new HttpClient(signing);
        using var first = new StringContent("{}");
        using var second = new StringContent("{}");

        await client.PostAsync("https://api.example.test/", first, TestContext.Current.CancellationToken);
        await client.PostAsync("https://api.example.test/", second, TestContext.Current.CancellationToken);

        probes.Should().Be(1);
    }

    [Theory]
    [InlineData("gzip")]
    [InlineData("br")]
    public async Task Send_WithSigningAndTransportCompression_NegotiatesAndDecompresses(string encoding)
    {
        await using var server = new CompressedTransportServer(encoding);
        var signing = new ApiSigningHandler(_ => Task.FromResult<ApiSigningCredential?>(Credential));
        using var client = new HttpClient(signing);
        using var content = new StringContent(GoldenBody, Encoding.UTF8, "application/json");

        using var response = await client.PostAsync(server.Url, content, TestContext.Current.CancellationToken);
        var body = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);

        body.Should().Be(CompressedTransportServer.ResponseBody);
        server.Signature.Should().NotBeNullOrEmpty();
        server.AcceptEncoding.Should().NotBeNull();
        var accepted = server.AcceptEncoding!.Split(',').Select(value => value.Trim()).ToArray();
        accepted.Should().Contain("gzip");
        accepted.Should().Contain("deflate");
        accepted.Should().Contain("br");
    }
}
