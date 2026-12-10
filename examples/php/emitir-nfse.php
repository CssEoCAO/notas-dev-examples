<?php
declare(strict_types=1);

/**
 * Emissão de NFS-e na API REST do notas.dev (/v1/notas) com PHP 8.1+ (apenas ext-curl, zero dependências).
 *
 * Uso:
 *   export NOTAS_API_KEY="nmcp_test_sua_chave_aqui"
 *   # Opcional (contas multi-CNPJ):
 *   # export NOTAS_EMPRESA_ID="emp_..."
 *   php examples/php/emitir-nfse.php
 */

$baseUrl = rtrim(getenv('NOTAS_BASE_URL') ?: 'https://notas.dev/v1', '/');
$apiKey = getenv('NOTAS_API_KEY') ?: '';
$empresaId = getenv('NOTAS_EMPRESA_ID') ?: '';

if ($apiKey === '') {
    fwrite(STDERR, "Defina NOTAS_API_KEY (gere uma chave nmcp_test_ grátis em https://notas.dev/app/chaves).\n");
    exit(1);
}

/**
 * @param array<string, string> $extraHeaders
 * @return array{status: int, headers: array<string, string>, body: string}
 */
function requisitar(
    string $metodo,
    string $url,
    string $apiKey,
    string $empresaId,
    ?array $payload = null,
    array $extraHeaders = [],
): array {
    $headers = [
        'Authorization: Bearer ' . $apiKey,
        'User-Agent: notas-dev-examples-php/1.0',
    ];
    if ($empresaId !== '') {
        // Multi-CNPJ vai SEMPRE no header X-Empresa-Id (nunca no corpo JSON).
        $headers[] = 'X-Empresa-Id: ' . $empresaId;
    }
    foreach ($extraHeaders as $k => $v) {
        $headers[] = "{$k}: {$v}";
    }
    if ($payload !== null) {
        $headers[] = 'Content-Type: application/json';
    }

    $ch = curl_init($url);
    $respHeaders = [];

    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $metodo,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_HEADERFUNCTION => static function ($ch, string $linha) use (&$respHeaders): int {
            $partes = explode(':', $linha, 2);
            if (count($partes) === 2) {
                $respHeaders[strtolower(trim($partes[0]))] = trim($partes[1]);
            }
            return strlen($linha);
        },
    ]);

    if ($payload !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($payload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
    }

    $body = curl_exec($ch);
    if ($body === false) {
        $erro = curl_error($ch);
        curl_close($ch);
        throw new RuntimeException("Falha de rede em {$metodo} {$url}: {$erro}");
    }

    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    return ['status' => $status, 'headers' => $respHeaders, 'body' => $body];
}

$idempotencyKey = getenv('IDEMPOTENCY_KEY') ?: 'pedido-php-1042-2026-12';
$payload = [
    'tomador_doc' => '11222333000181',
    'tomador_razao' => 'Acme Digital LTDA',
    'valor' => '150.00', // Em nmcp_test_, ",03" simula pendente e ",01" simula rejeição
    'competencia' => '2026-12',
    'discriminacao' => 'Desenvolvimento e manutencao de software - Pedido #1042',
];

$resp = requisitar('POST', "{$baseUrl}/notas", $apiKey, $empresaId, $payload, [
    'Idempotency-Key' => $idempotencyKey,
]);

$dados = json_decode($resp['body'], true, 512, JSON_THROW_ON_ERROR);
if ($resp['status'] < 200 || $resp['status'] >= 300) {
    $codigo = $dados['error'] ?? 'erro';
    $detalhe = $dados['detail'] ?? $resp['body'];
    fwrite(STDERR, "HTTP {$resp['status']} ({$codigo}): {$detalhe}\n");
    exit(1);
}

$nota = $dados['nota'];
$replayed = ($resp['headers']['idempotency-replayed'] ?? '') === 'true' ? 'true' : 'false';
echo "Emissão recebida: nota_id={$nota['nota_id']} status={$nota['status']} replayed={$replayed}\n";

for ($tentativa = 1; $tentativa <= 15 && $nota['status'] === 'pendente'; $tentativa++) {
    echo "[polling {$tentativa}/15] Nota {$nota['nota_id']} pendente; aguardando 5s...\n";
    sleep(5);
    $consulta = requisitar('GET', "{$baseUrl}/notas/{$nota['nota_id']}", $apiKey, $empresaId);
    $consultaDados = json_decode($consulta['body'], true, 512, JSON_THROW_ON_ERROR);
    if ($consulta['status'] < 200 || $consulta['status'] >= 300) {
        fwrite(STDERR, "Erro ao consultar nota: {$consulta['body']}\n");
        exit(1);
    }
    $nota = $consultaDados['nota'];
}

if ($nota['status'] === 'emitida') {
    foreach (['danfse' => 'pdf', 'xml' => 'xml'] as $tipo => $ext) {
        $dl = requisitar('GET', "{$baseUrl}/notas/{$nota['nota_id']}/{$tipo}", $apiKey, $empresaId);
        if ($dl['status'] !== 200) {
            fwrite(STDERR, "Erro HTTP {$dl['status']} ao baixar {$tipo}: {$dl['body']}\n");
            exit(1);
        }
        $arquivo = "nfse-{$nota['nota_id']}.{$ext}";
        file_put_contents($arquivo, $dl['body']);
        echo "Salvo: {$arquivo} (" . strlen($dl['body']) . " bytes)\n";
    }
} elseif ($nota['status'] === 'rejeitada') {
    fwrite(STDERR, "Nota rejeitada (sem cobrança): " . ($nota['erro'] ?? 'sem detalhe') . "\n");
    exit(1);
}
