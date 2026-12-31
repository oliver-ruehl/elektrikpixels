<?php
/**
 * ElektrikPixels — server-side storage (no database).
 *   GET  api.php?share=<8hex>[&owner=<hex>] -> {id, data, mode, palette, created, owned}
 *   POST api.php { share: "<base64>", mode: "amiga"|"c64", palette: int, owner: "<64hex>", [update: "<8hex>"] } -> {id}
 *   POST api.php { delete: "<8hex>", owner: "<64hex>" } -> {ok}
 *   GET/POST api.php?get|name=<allowed file> for legacy slot compatibility.
 * Files live in ./data/, web-protected by .htaccess. Writes use flock + atomic rename.
 */
header('Content-Type: application/json; charset=utf-8');

$storeDir = __DIR__ . '/data';
$shareDir = $storeDir . '/shares';
if (!is_dir($storeDir)) @mkdir($storeDir, 0700, true);
if (is_dir($storeDir) && !file_exists($storeDir . '/.htaccess')) {
    @file_put_contents($storeDir . '/.htaccess', "Require all denied\n");
}
if (!is_dir($shareDir)) @mkdir($shareDir, 0700, true);

function validShareId($id) {
    return is_string($id) && (bool) preg_match('/^[0-9a-f]{8}$/', $id);
}
function validOwner($owner) {
    return is_string($owner) && (bool) preg_match('/^[0-9a-f]{32,128}$/i', $owner);
}
function ownerHash($owner) {
    return hash('sha256', strtolower($owner));
}
function sharePath($id) {
    global $shareDir;
    return $shareDir . '/' . $id . '.json';
}

$ALLOWED = ['ep.amiga.iff', 'ep.c64.kla', 'settings.json', 'autosave.json'];
$MAX_BYTES = 4 * 1024 * 1024;

function send($code, $obj) {
    http_response_code($code);
    echo json_encode($obj);
    exit;
}
function safeName($name) {
    global $ALLOWED;
    return in_array($name, $ALLOWED, true) ? $name : null;
}

$method = $_SERVER['REQUEST_METHOD'];
$lock = @fopen($storeDir . '/.lock', 'c+');
if (!$lock) send(500, ['error' => 'lock_failed']);
if (!flock($lock, LOCK_EX)) send(500, ['error' => 'lock_failed']);

if ($method === 'GET') {
    if (isset($_GET['share'])) {
        $id = strtolower($_GET['share']);
        if (!validShareId($id)) { flock($lock, LOCK_UN); fclose($lock); send(400, ['error' => 'bad_id']); }
        $path = sharePath($id);
        if (!file_exists($path)) { flock($lock, LOCK_UN); fclose($lock); send(404, ['error' => 'not_found']); }
        $obj = json_decode(file_get_contents($path), true);
        if (!is_array($obj) || !isset($obj['data'])) { flock($lock, LOCK_UN); fclose($lock); send(500, ['error' => 'corrupt']); }
        $owned = isset($_GET['owner']) && validOwner($_GET['owner']) &&
                 hash_equals($obj['owner_hash'] ?? '', ownerHash($_GET['owner']));
        flock($lock, LOCK_UN); fclose($lock);
        send(200, ['id' => $id, 'data' => $obj['data'], 'mode' => $obj['mode'] ?? 'amiga',
                   'palette' => $obj['palette'] ?? 0, 'created' => $obj['created'] ?? null,
                   'owned' => $owned, 'title' => $obj['title'] ?? null]);
    }
    if (isset($_GET['list'])) {
        $files = [];
        foreach ($ALLOWED as $n) {
            $p = $storeDir . '/' . $n;
            if (file_exists($p)) $files[$n] = ['size' => filesize($p), 'mtime' => filemtime($p)];
        }
        flock($lock, LOCK_UN); fclose($lock);
        send(200, ['files' => $files]);
    }
    $name = safeName($_GET['get'] ?? '');
    if (!$name) { flock($lock, LOCK_UN); fclose($lock); send(400, ['error' => 'bad_name']); }
    $path = $storeDir . '/' . $name;
    if (!file_exists($path)) { flock($lock, LOCK_UN); fclose($lock); send(404, ['error' => 'not_found']); }
    $raw = file_get_contents($path);
    flock($lock, LOCK_UN); fclose($lock);
    send(200, ['name' => $name, 'data' => base64_encode($raw), 'size' => strlen($raw)]);
}

if ($method === 'POST') {
    $body = file_get_contents('php://input');
    if (strlen($body) > $MAX_BYTES * 2) { flock($lock, LOCK_UN); fclose($lock); send(413, ['error' => 'too_large']); }
    $data = json_decode($body, true);
    if (!is_array($data)) { flock($lock, LOCK_UN); fclose($lock); send(400, ['error' => 'bad_json']); }

    if (isset($data['delete'])) {
        $id = strtolower((string)$data['delete']);
        if (!validShareId($id) || !validOwner($data['owner'] ?? null)) {
            flock($lock, LOCK_UN); fclose($lock); send(400, ['error' => 'bad_payload']);
        }
        $path = sharePath($id);
        if (!file_exists($path)) { flock($lock, LOCK_UN); fclose($lock); send(404, ['error' => 'not_found']); }
        $obj = json_decode(file_get_contents($path), true);
        if (!is_array($obj) || !hash_equals($obj['owner_hash'] ?? '', ownerHash($data['owner']))) {
            flock($lock, LOCK_UN); fclose($lock); send(403, ['error' => 'not_owner']);
        }
        if (!unlink($path)) { flock($lock, LOCK_UN); fclose($lock); send(500, ['error' => 'delete_failed']); }
        flock($lock, LOCK_UN); fclose($lock);
        send(200, ['ok' => true, 'deleted' => $id]);
    }

    if (isset($data['share'])) {
        $b64 = $data['share'];
        if (!is_string($b64) || !validOwner($data['owner'] ?? null)) {
            flock($lock, LOCK_UN); fclose($lock); send(400, ['error' => 'bad_payload']);
        }
        $raw = base64_decode($b64, true);
        $mode = ($data['mode'] ?? 'amiga') === 'c64' ? 'c64' : 'amiga';
        if ($mode === 'c64' && strlen($raw) !== 10003) { flock($lock, LOCK_UN); fclose($lock); send(400, ['error' => 'bad_kla_size']); }
        if ($mode === 'amiga' && (strlen($raw) < 20 || substr($raw, 0, 4) !== 'FORM')) {
            flock($lock, LOCK_UN); fclose($lock); send(400, ['error' => 'bad_iff']);
        }
        $pal = isset($data['palette']) ? max(0, min(255, (int)$data['palette'])) : 0;
        $oh = ownerHash($data['owner']);
        $update = isset($data['update']) ? strtolower((string)$data['update']) : null;
        if ($update !== null) {
            if (!validShareId($update)) { flock($lock, LOCK_UN); fclose($lock); send(400, ['error' => 'bad_id']); }
            $path = sharePath($update);
            if (!file_exists($path)) { flock($lock, LOCK_UN); fclose($lock); send(404, ['error' => 'not_found']); }
            $old = json_decode(file_get_contents($path), true);
            if (!is_array($old) || !hash_equals($old['owner_hash'] ?? '', $oh)) {
                flock($lock, LOCK_UN); fclose($lock); send(403, ['error' => 'not_owner']);
            }
            $id = $update;
        } else {
            $id = bin2hex(random_bytes(4));
            while (file_exists(sharePath($id))) $id = bin2hex(random_bytes(4));
        }
        $payload = ['data' => $b64, 'mode' => $mode, 'palette' => $pal,
                    'created' => gmdate('c'), 'owner_hash' => $oh,
                    'title' => is_string($data['title'] ?? null) ? substr($data['title'], 0, 80) : null];
        $tmp = $shareDir . '/.tmp.' . bin2hex(random_bytes(6));
        if (file_put_contents($tmp, json_encode($payload)) === false) {
            @unlink($tmp); flock($lock, LOCK_UN); fclose($lock); send(500, ['error' => 'write_failed']);
        }
        if (!rename($tmp, sharePath($id))) {
            @unlink($tmp); flock($lock, LOCK_UN); fclose($lock); send(500, ['error' => 'rename_failed']);
        }
        flock($lock, LOCK_UN); fclose($lock);
        send(200, ['ok' => true, 'id' => $id, 'mode' => $mode]);
    }

    $name = safeName($data['name'] ?? ($_GET['save'] ?? ''));
    $b64 = $data['data'] ?? null;
    if (!$name || !is_string($b64)) { flock($lock, LOCK_UN); fclose($lock); send(400, ['error' => 'bad_payload']); }
    $raw = base64_decode($b64, true);
    if ($raw === false || strlen($raw) > $MAX_BYTES) { flock($lock, LOCK_UN); fclose($lock); send(400, ['error' => 'bad_data']); }
    if ($name === 'settings.json' || $name === 'autosave.json') {
        if (!is_array(json_decode($raw, true))) { flock($lock, LOCK_UN); fclose($lock); send(400, ['error' => 'bad_json_data']); }
    }
    $tmp = $storeDir . '/.tmp.' . bin2hex(random_bytes(6));
    if (file_put_contents($tmp, $raw) === false) {
        @unlink($tmp); flock($lock, LOCK_UN); fclose($lock); send(500, ['error' => 'write_failed']);
    }
    if (!rename($tmp, $storeDir . '/' . $name)) {
        @unlink($tmp); flock($lock, LOCK_UN); fclose($lock); send(500, ['error' => 'rename_failed']);
    }
    flock($lock, LOCK_UN); fclose($lock);
    send(200, ['ok' => true, 'name' => $name, 'size' => strlen($raw)]);
}

flock($lock, LOCK_UN); fclose($lock);
send(405, ['error' => 'method_not_allowed']);
