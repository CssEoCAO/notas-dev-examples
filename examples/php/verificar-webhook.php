<?php
declare(strict_types=1);

/**
 * Verificação de assinatura HMAC-SHA256 dos webhooks do notas.dev em PHP 8.1+ (zero dependências).
 *
 * Self-test local (CLI):
 *   php examples/php/verificar-webhook.php --self-test
 *
 * Em produção (Laravel, WordPress, Slim ou PHP puro):
 *   Leia o corpo cru com `file_get_contents('php://input')` ANTES de `json_decode()`.
 */

const TOLERANCIA_SEGUNDOS = 300;

function verificarAssinaturaNotasDev(
    string $segredo,
    ?string $cabecalho,
    string $corpoCru,
    ?int $agoraSegundos = null,
): bool {
    if ($segredo === '' || $cabecalho === null) {
        return false;
    }
    if (!preg_match('/^t=(\d+),v1=([0-9a-f]+)$/', trim($cabecalho), $m)) {
        return false;
    }

    $timestamp = (int) $m[1];
    $assinaturaRecebida = $m[2];
    $agora = $agoraSegundos ?? time();

    if (abs($agora - $timestamp) > TOLERANCIA_SEGUNDOS) {
        return false;
    }

    $esperado = hash_hmac('sha256', "{$timestamp}.{$corpoCru}", $segredo);
    return hash_equals($esperado, $assinaturaRecebida);
}

if (PHP_SAPI === 'cli' && in_array('--self-test', $argv ?? [], true)) {
    $segredo = 'whsec_exemplo_php_local';
    $agora = time();
    $corpo = json_encode([
        'id' => 'ent_php0000000000000000000000000000',
        'evento' => 'nota.autorizada',
        'criado_em' => gmdate('c', $agora),
        'nota' => ['nota_id' => 1284, 'status' => 'emitida', 'valor' => '150.00'],
    ], JSON_THROW_ON_ERROR);

    $valido = 't=' . $agora . ',v1=' . hash_hmac('sha256', "{$agora}.{$corpo}", $segredo);
    $antigoTs = $agora - 600;
    $antigo = 't=' . $antigoTs . ',v1=' . hash_hmac('sha256', "{$antigoTs}.{$corpo}", $segredo);

    $ok = verificarAssinaturaNotasDev($segredo, $valido, $corpo, $agora)
        && !verificarAssinaturaNotasDev($segredo, $valido, $corpo . ' ', $agora)
        && !verificarAssinaturaNotasDev($segredo, $antigo, $corpo, $agora)
        && !verificarAssinaturaNotasDev('whsec_outro', $valido, $corpo, $agora);

    if (!$ok) {
        fwrite(STDERR, "Self-test falhou.\n");
        exit(1);
    }
    echo "Self-test PHP OK: assinatura válida aceita; corpo alterado, replay > 300s e segredo errado rejeitados.\n";
    exit(0);
}

// Exemplo de endpoint HTTP direto (quando servido por PHP-FPM / built-in server):
if (PHP_SAPI !== 'cli') {
    $segredo = getenv('WEBHOOK_SECRET') ?: '';
    $corpoCru = file_get_contents('php://input') ?: '';
    $assinatura = $_SERVER['HTTP_X_NOTAS_ASSINATURA'] ?? null;
    $evento = $_SERVER['HTTP_X_NOTAS_EVENTO'] ?? '';
    $entregaId = $_SERVER['HTTP_X_NOTAS_ENTREGA'] ?? '';

    header('Content-Type: application/json');

    if (!verificarAssinaturaNotasDev($segredo, $assinatura, $corpoCru)) {
        http_response_code(401);
        echo json_encode(['error' => 'assinatura_invalida']);
        exit;
    }

    $payload = json_decode($corpoCru, true, 512, JSON_THROW_ON_ERROR);

    // Em produção: verifique se $entregaId já foi salvo no banco/Redis para deduplicação
    // e processe downloads/e-mails em fila para responder 200 em < 10 segundos.
    error_log("[notas.dev] evento={$evento} entrega={$entregaId} nota=" . ($payload['nota']['nota_id'] ?? 'n/a'));

    http_response_code(200);
    echo json_encode(['ok' => true]);
}
