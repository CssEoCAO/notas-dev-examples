// Emissão de NFS-e na API REST do notas.dev (/v1/notas) com C# / .NET 8+ (zero pacotes NuGet).
//
// Recursos demonstrados:
//   - Autenticação Bearer (compatível com chave de teste nmcp_test_ sem certificado A1)
//   - Idempotency-Key obrigatória e header opcional X-Empresa-Id (multi-CNPJ)
//   - Polling para nota "pendente" e download direto de DANFSe (PDF) e XML
//
// Como rodar em um projeto console .NET 8+:
//   dotnet new console -n NotasDevDemo
//   cp examples/csharp/EmitirNfse.cs NotasDevDemo/Program.cs
//   NOTAS_API_KEY="nmcp_test_sua_chave" dotnet run --project NotasDevDemo

using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;

var baseUrl = (Environment.GetEnvironmentVariable("NOTAS_BASE_URL") ?? "https://notas.dev/v1").TrimEnd('/');
var apiKey = Environment.GetEnvironmentVariable("NOTAS_API_KEY") ?? "";
var empresaId = Environment.GetEnvironmentVariable("NOTAS_EMPRESA_ID") ?? "";
var idempotencyKey = Environment.GetEnvironmentVariable("IDEMPOTENCY_KEY") ?? "pedido-dotnet-1042-2026-12";

if (string.IsNullOrWhiteSpace(apiKey))
{
    Console.Error.WriteLine("Defina NOTAS_API_KEY (gere uma chave nmcp_test_ grátis em https://notas.dev/app/chaves).");
    Environment.Exit(1);
}

using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
http.DefaultRequestHeaders.UserAgent.ParseAdd("notas-dev-examples-csharp/1.0");
if (!string.IsNullOrWhiteSpace(empresaId))
{
    // Multi-CNPJ vai SEMPRE no cabeçalho X-Empresa-Id (nunca no corpo JSON).
    http.DefaultRequestHeaders.Add("X-Empresa-Id", empresaId);
}

var payload = new
{
    tomador_doc = "11222333000181",
    tomador_razao = "Acme Digital LTDA",
    valor = "150.00", // Em nmcp_test_, ",03" simula pendente e ",01" simula rejeição
    competencia = "2026-12",
    discriminacao = "Desenvolvimento e manutencao de software - Pedido #1042"
};

using var emitirReq = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/notas")
{
    Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json")
};
emitirReq.Headers.Add("Idempotency-Key", idempotencyKey);

using var emitirResp = await http.SendAsync(emitirReq);
var emitirBody = await emitirResp.Content.ReadAsStringAsync();

if (!emitirResp.IsSuccessStatusCode)
{
    Console.Error.WriteLine($"HTTP {(int)emitirResp.StatusCode}: {emitirBody}");
    Environment.Exit(1);
}

using var docInicial = JsonDocument.Parse(emitirBody);
var nota = docInicial.RootElement.GetProperty("nota");
var notaId = nota.GetProperty("nota_id").GetInt64();
var status = nota.GetProperty("status").GetString() ?? "";
var replayed = emitirResp.Headers.TryGetValues("idempotency-replayed", out var vals)
    && vals.Any(v => v == "true");

Console.WriteLine($"Emissão recebida: nota_id={notaId} status={status} replayed={replayed}");

for (var i = 1; i <= 15 && status == "pendente"; i++)
{
    Console.WriteLine($"[polling {i}/15] Nota {notaId} pendente; aguardando 5s...");
    await Task.Delay(TimeSpan.FromSeconds(5));
    var consultaBody = await http.GetStringAsync($"{baseUrl}/notas/{notaId}");
    using var docConsulta = JsonDocument.Parse(consultaBody);
    status = docConsulta.RootElement.GetProperty("nota").GetProperty("status").GetString() ?? "";
}

if (status == "emitida")
{
    var pdfBytes = await http.GetByteArrayAsync($"{baseUrl}/notas/{notaId}/danfse");
    var xmlBytes = await http.GetByteArrayAsync($"{baseUrl}/notas/{notaId}/xml");
    await File.WriteAllBytesAsync($"nfse-{notaId}.pdf", pdfBytes);
    await File.WriteAllBytesAsync($"nfse-{notaId}.xml", xmlBytes);
    Console.WriteLine($"Salvo: nfse-{notaId}.pdf ({pdfBytes.Length} bytes) e nfse-{notaId}.xml ({xmlBytes.Length} bytes)");
}
else if (status == "rejeitada")
{
    Console.Error.WriteLine($"Nota {notaId} rejeitada (sem cobrança). Consulte GET /v1/notas/{notaId} para o motivo.");
    Environment.Exit(1);
}
