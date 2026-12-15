// Собирает и подписывает mate-trainer.apk без Gradle.
// Нужны JDK 17+ и Android SDK (платформа 35, build-tools 35 или новее).
// Перед выпуском новой версии увеличить VERSION: иначе телефон не поставит её поверх старой.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = 1;
const MIN_SDK = 26;
const TARGET_SDK = 35;

const here = fileURLToPath(new URL('.', import.meta.url));
const out = join(here, 'build');
const apk = join(here, '..', 'mate-trainer.apk');
const sdk = process.env.ANDROID_HOME ?? join(homedir(), 'AppData/Local/Android/Sdk');
const tools = join(sdk, 'build-tools', readdirSync(join(sdk, 'build-tools'))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1));
const platform = join(sdk, 'platforms', `android-${TARGET_SDK}`, 'android.jar');
const run = (file, args, cwd = here) => execFileSync(file, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
const walk = (dir) => readdirSync(dir, { recursive: true }).map((f) => join(dir, f)).filter((f) => statSync(f).isFile());

// Ключ подписи создаётся один раз. Его нельзя терять и нельзя публиковать.
const keystore = join(here, 'signing.p12');
const secret = join(here, 'signing-password.txt');
if (!existsSync(keystore)) {
  if (!existsSync(secret)) writeFileSync(secret, randomBytes(24).toString('hex'));
  run('keytool', ['-genkeypair', '-keystore', keystore, '-storetype', 'PKCS12', '-storepass:file', secret,
    '-alias', 'mate-trainer', '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10000', '-dname', 'CN=Mate Trainer']);
  console.log('Создан новый ключ подписи: android/signing.p12');
}

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'classes'), { recursive: true });

run(join(tools, 'aapt2'), ['compile', '--dir', join(here, 'res'), '-o', join(out, 'res.zip')]);
run(join(tools, 'aapt2'), ['link', '-I', platform, '--manifest', join(here, 'AndroidManifest.xml'),
  '--min-sdk-version', `${MIN_SDK}`, '--target-sdk-version', `${TARGET_SDK}`,
  '--version-code', `${VERSION}`, '--version-name', `${VERSION}`,
  '--java', join(out, 'gen'), '-o', join(out, 'app.apk'), join(out, 'res.zip')]);
run('javac', ['-encoding', 'UTF-8', '--release', '17', '-Xlint:-options', '-classpath', platform,
  '-d', join(out, 'classes'), ...walk(join(here, 'src')), ...walk(join(out, 'gen'))]);
run('java', ['-cp', join(tools, 'lib/d8.jar'), 'com.android.tools.r8.D8', '--release',
  '--lib', platform, '--min-api', `${MIN_SDK}`, '--output', out,
  ...walk(join(out, 'classes')).filter((f) => f.endsWith('.class'))]);
run(join(tools, 'aapt'), ['add', 'app.apk', 'classes.dex'], out);
run(join(tools, 'zipalign'), ['-f', '-p', '4', 'app.apk', 'aligned.apk'], out);
run('java', ['-jar', join(tools, 'lib/apksigner.jar'), 'sign', '--ks', keystore, '--ks-pass', `file:${secret}`,
  '--v4-signing-enabled', 'false', '--out', apk, join(out, 'aligned.apk')]);
run('java', ['-jar', join(tools, 'lib/apksigner.jar'), 'verify', '--print-certs', apk]);
console.log(`Готово: mate-trainer.apk, ${Math.round(readFileSync(apk).length / 1024)} КБ, версия ${VERSION}`);
