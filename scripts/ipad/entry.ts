export function entry(error = false) {
  return `<!doctype html>
<html lang="ru"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Подключить iPad · Штрих</title>
<style>
*{box-sizing:border-box}
body{margin:0;display:grid;place-items:center;min-height:100dvh;background:#f6f7f4;color:#14251e;font:16px/1.5 system-ui}
main{width:min(420px,calc(100% - 32px));border-radius:24px;padding:31px;background:#fff;border:1px solid #dfe4de}
b{font-size:21px;color:#1a533d;display:flex;align-items:center;gap:8px;letter-spacing:-.7px}
h1{font-size:27px;margin:32px 0 0;letter-spacing:-1px;}
p{color:#4d5e56;margin:7px 0 24px}
input,button{display:block;width:100%;height:52px;border-radius:13px;font:inherit;}
input{border:1px solid #adbdb5;padding:0 12px;letter-spacing:7px;font-size:23px;margin-top:8px;text-align:center;}
button{border:none;background:#154630;color:white;font-weight:600;cursor:pointer;margin-top:16px}
[role=alert]{color:#a41622;font-size:15px;margin-top:10px}
</style></head>
<body><main><b><svg width="37" height="32" viewBox="0 0 64 48"><path d="M12 9C-10 63 13 43 29 9Q13 61 43 10Q25 56 60 22" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>Штрих</b>
<h1>Подключить iPad</h1>
<p>Введите восемь цифр из окна «Подключить iPad» на вашем Mac.</p>
<form method="post"><label for="pin">Код доступа</label><input id="pin" name="pin" inputmode="numeric" autocomplete="one-time-code" minlength="8" maxlength="8" pattern="[0-9]{8}" required autofocus>
${error ? '<div role="alert">Код не подошёл. Сверьте его с кодом на Mac.</div>' : ''}
<button type="submit">Продолжить</button></form></main></body></html>`;
}
