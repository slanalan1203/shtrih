import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const read = (file) => readFileSync(file, 'utf8');
const packageInfo = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json')).packages;
const all = Object.entries(lock).filter(([path]) => path);
const declarations = new Map();
const noticeBlocks = [];
const missing = [];

// Keep this list in sync with the browser assets served by server/main.ts.
function pdfNotices(path, title) {
  const notices = new Set();
  for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs', 'pdf.renderer.min.mjs']) {
    const source = read(join(path, 'legacy/build', name));
    const header = source.match(/^\/\*\*.*?@licend.*?\*\//s);
    const core = source.match(
      /copyright:"([^"]+)",license:"([^"]+\/core-js\/blob\/v([\d.]+)\/LICENSE)"/,
    );
    if (!header || !core) throw new Error('Проверьте уведомления PDF.js в ' + name);
    notices.add(title + ' · legacy/build\n\n' + header[0]);
    notices.add(title + ' · core-js ' + core[3] + '\n\n' + core[1] + '\n' + core[2]);
  }
  for (const folder of ['cmaps', 'iccs', 'standard_fonts', 'wasm']) {
    const files = readdirSync(join(path, folder))
      .filter((name) => /^(?:license|notice|copyright|copying)(?:[_.-].*)?$/i.test(name))
      .sort();
    if (!files.length) throw new Error('Не найдены уведомления PDF.js в ' + folder);
    for (const name of files)
      notices.add(title + ' · ' + folder + '/' + name + '\n\n' + read(join(path, folder, name)).trim());
  }
  return notices;
}

for (const [path, metadata] of all) {
  const integrity = metadata.inBundle
    ? lock[path.slice(0, path.lastIndexOf('/node_modules/'))]?.integrity
    : metadata.integrity;
  if (!metadata.license || !metadata.version || !integrity)
    throw new Error('Проверьте метаданные ' + path);
  declarations.set(metadata.license, (declarations.get(metadata.license) || 0) + 1);
  if (metadata.dev || !existsSync(join(path, 'package.json'))) continue;
  const name = path.split('node_modules/').at(-1);
  const title = name + ' ' + metadata.version;
  const notices = readdirSync(path, { withFileTypes: true })
    .filter(
      (file) =>
        file.isFile() && /^(?:licen[sc]es?|notice|copyright|copying)(?:[.-].*)?$/i.test(file.name),
    )
    .map((file) => file.name)
    .sort();
  if (!notices.length) missing.push(title + ' · ' + metadata.license + ' · ' + metadata.resolved);
  else
    noticeBlocks.push(
      [title + ' · ' + metadata.license, ...notices.map((file) => read(join(path, file)).trim())].join(
        '\n\n',
      ),
    );
  if (name === 'pdfjs-dist') noticeBlocks.push(...pdfNotices(path, title));
}
const rows = [
  '# Зависимости и лицензии',
  '',
  'Сводку создаёт команда `npm run licenses` после `npm ci`. Проверены версии прямых зависимостей и декларации лицензий всех ' +
    all.length +
    ' записей в [package-lock.json](package-lock.json). Для каждого пакета проверено наличие контрольной суммы integrity у него или у включающего его архива. В подсчёт входят варианты для разных платформ и повторные вхождения.',
  '',
  'В [уведомлениях](public/notices.txt) собраны тексты LICENSE, NOTICE и аналогичных файлов из корня установленных пакетов исполнения на машине сборки. Если файла в корне нет, в конце указаны объявленная лицензия и исходный пакет.',
  '',
];
for (const [group, deps] of [
  ['Сервер и приложение', packageInfo.dependencies],
  ['Разработка, сборка и проверки', packageInfo.devDependencies],
]) {
  rows.push('## ' + group, '', '| Пакет | Версия | Лицензия из npm |', '| --- | --- | --- |');
  for (const name of Object.keys(deps).sort()) {
    const path = join('node_modules', name);
    const item = lock['node_modules/' + name];
    const actual = JSON.parse(read(join(path, 'package.json')));
    if (
      !item ||
      deps[name] !== item.version ||
      actual.version !== item.version ||
      actual.license !== item.license
    )
      throw new Error('Несоответствие версии или лицензии ' + name);
    rows.push(
      '| [' +
        name +
        '](https://www.npmjs.com/package/' +
        name +
        '/v/' +
        item.version +
        ') | ' +
        item.version +
        ' | ' +
        item.license +
        ' |',
    );
  }
  rows.push('');
}
rows.push('## Сводка полного дерева', '', '| Декларация | Записей |', '| --- | ---: |');
for (const [license, count] of [...declarations.entries()].sort((a, b) => b[1] - a[1]))
  rows.push('| ' + license + ' | ' + count + ' |');
rows.push(
  '',
  '## Перед распространением сборок',
  '',
  '- Архив проекта поставляется как исходный код без сторонних исполняемых файлов. Встроенный процесс [PostgreSQL](https://www.postgresql.org/about/licence/) имеет собственную лицензию. Обёртка embedded-postgres объявляет MIT.',
  '- [Sharp](https://sharp.pixelplumbing.com/install/) использует нативные сборки libvips. В lock-файле присутствуют варианты LGPL-3.0-or-later. При передаче готового образа нужно учесть условия именно тех бинарных библиотек, которые он содержит.',
  '- Шрифты Onest и Caveat распространяются по OFL-1.1. У lucide-react в файле LICENSE есть условия ISC и MIT для значков, происходящих из Feather. Оригинальные тексты включены в уведомления.',
  '- Для PDF.js в уведомления включены лицензии на таблицы CMap, профиль ICC, шрифты Foxit и Liberation Sans, а также модули WebAssembly (JBIG2, OpenJPEG, QCMS и QuickJS). В `standard_fonts/LICENSE_LIBERATION` приведены условия GPL v2 с исключениями. Для встроенного core-js указаны авторы и ссылка на лицензию этой версии.',
  '- Среди транзитивных зависимостей есть EPL-2.0, MPL-2.0 и CC-BY-4.0. Для передачи изменённых библиотек, публичной сборки или Docker-образа нужна отдельная проверка состава, исходных текстов и уведомлений.',
  '- Проверка основана на данных установленных пакетов, она не заменяет юридическую экспертизу. Сведения о компонентах не устанавливают лицензию на авторский код приложения.',
  '',
);
mkdirSync('public', { recursive: true });
writeFileSync('LICENSES.md', rows.join('\n'));
writeFileSync(
  'public/notices.txt',
  [
    'Third-party software notices · Штрих',
    ...noticeBlocks,
    'Packages without a top-level notice file',
    ...missing,
  ].join('\n\n' + '='.repeat(64) + '\n\n') + '\n',
);
console.log(
  'Проверено ' +
    all.length +
    ' записей, ' +
    Object.keys(packageInfo.dependencies).length +
    ' прямых рабочих зависимостей, ' +
    Object.keys(packageInfo.devDependencies).length +
    ' для разработки. Сохранены LICENSES.md и public/notices.txt.',
);
