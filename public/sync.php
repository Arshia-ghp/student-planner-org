<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

function respond(int $status, array $body): void {
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    respond(405, ['ok' => false, 'error' => 'فقط درخواست POST پذیرفته می‌شود.']);
}

$raw = file_get_contents('php://input');
if ($raw === false || strlen($raw) > 2 * 1024 * 1024) {
    respond(413, ['ok' => false, 'error' => 'حجم اطلاعات بیش از حد مجاز است.']);
}
$input = json_decode($raw, true);
if (!is_array($input)) respond(400, ['ok' => false, 'error' => 'درخواست JSON معتبر نیست.']);

$configPath = __DIR__ . '/private-data/config.php';
if (!is_file($configPath)) {
    respond(503, ['ok' => false, 'error' => 'راه‌اندازی سرور کامل نشده؛ فایل private-data/config.php را بساز.']);
}
$config = require $configPath;
$expectedPin = is_array($config) ? (string)($config['pin'] ?? '') : '';
$providedPin = (string)($input['pin'] ?? '');
if (strlen($expectedPin) < 24 || str_starts_with($expectedPin, 'REPLACE_WITH_') || !hash_equals($expectedPin, $providedPin)) {
    respond(403, ['ok' => false, 'error' => 'کد همگام‌سازی نادرست است یا هنوز تنظیم نشده است.']);
}

$action = (string)($input['action'] ?? '');
$dataDir = __DIR__ . '/private-data';
if (!is_dir($dataDir) && !mkdir($dataDir, 0700, true) && !is_dir($dataDir)) {
    respond(500, ['ok' => false, 'error' => 'ساخت پوشه امن اطلاعات ممکن نشد.']);
}
$dataFile = $dataDir . '/planner-data.json';
$handle = @fopen($dataFile, 'c+');
if ($handle === false) respond(500, ['ok' => false, 'error' => 'فایل ذخیره‌سازی روی هاست قابل نوشتن نیست.']);

if ($action === 'pull') {
    if (!flock($handle, LOCK_SH)) { fclose($handle); respond(503, ['ok'=>false,'error'=>'قفل خواندن برقرار نشد؛ دوباره تلاش کن.']); }
    rewind($handle);
    $stored = stream_get_contents($handle);
    flock($handle, LOCK_UN);
    fclose($handle);
    $decoded = $stored ? json_decode($stored, true) : null;
    if (!is_array($decoded)) $decoded = ['tasks'=>[],'classes'=>[],'deadlines'=>[],'revision'=>0];
    respond(200, ['ok'=>true,'data'=>$decoded]);
}

if ($action === 'push') {
    $data = $input['data'] ?? null;
    if (!is_array($data) || !isset($data['tasks'],$data['classes'],$data['deadlines'])
        || !is_array($data['tasks']) || !is_array($data['classes']) || !is_array($data['deadlines'])) {
        fclose($handle);
        respond(400, ['ok'=>false,'error'=>'ساختار اطلاعات برنامه معتبر نیست.']);
    }
    $encoded = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    if ($encoded === false || strlen($encoded) > 2 * 1024 * 1024) { fclose($handle); respond(413,['ok'=>false,'error'=>'حجم اطلاعات بیش از حد مجاز است.']); }
    if (!flock($handle, LOCK_EX)) { fclose($handle); respond(503,['ok'=>false,'error'=>'قفل ذخیره‌سازی برقرار نشد؛ دوباره تلاش کن.']); }
    rewind($handle);
    $ok = ftruncate($handle, 0) && fwrite($handle, $encoded) !== false && fflush($handle);
    flock($handle, LOCK_UN);
    fclose($handle);
    if (!$ok) respond(500,['ok'=>false,'error'=>'ذخیره اطلاعات روی هاست ناموفق بود.']);
    respond(200,['ok'=>true,'savedAt'=>gmdate('c')]);
}

fclose($handle);
respond(400,['ok'=>false,'error'=>'عملیات درخواستی شناخته نشد.']);
