import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packagePath = path.join(root, 'package.json')
const gradlePath = path.join(root, 'android', 'app', 'build.gradle')
const packageJson = JSON.parse(fs.readFileSync(packagePath, 'utf8'))
const version = String(packageJson.version || '')

const semver = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version)
if (!semver) {
  throw new Error('نسخه package.json باید به شکل MAJOR.MINOR.PATCH باشد؛ مقدار فعلی: ' + version)
}

const major = Number(semver[1])
const minor = Number(semver[2])
const patch = Number(semver[3])
// Stable monotonic mapping: 1.3.6 -> 1003006, 1.3.7 -> 1003007, 1.4.0 -> 1004000.
const versionCode = major * 1_000_000 + minor * 1_000 + patch
if (!Number.isSafeInteger(versionCode) || versionCode < 1 || versionCode > 2_100_000_000) {
  throw new Error('versionCode محاسبه‌شده خارج از محدوده معتبر Android است: ' + versionCode)
}

const requiredEnv = [
  'ANDROID_KEYSTORE_FILE',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEY_ALIAS',
  'ANDROID_KEY_PASSWORD'
]
const missingEnv = requiredEnv.filter(name => !process.env[name]?.trim())
if (missingEnv.length) {
  throw new Error('متغیرهای امضای انتشار تنظیم نشده‌اند: ' + missingEnv.join(', '))
}
if (!fs.existsSync(process.env.ANDROID_KEYSTORE_FILE)) {
  throw new Error('فایل keystore در مسیر تعیین‌شده پیدا نشد.')
}

if (!fs.existsSync(gradlePath)) {
  throw new Error('فایل android/app/build.gradle پیدا نشد؛ ابتدا npx cap add android و npx cap sync android را اجرا کن.')
}

let gradle = fs.readFileSync(gradlePath, 'utf8')

if (!/versionCode\s+\d+/.test(gradle)) {
  throw new Error('در build.gradle الگوی versionCode پیدا نشد؛ قالب Capacitor بررسی شود.')
}
if (!/versionName\s+["'][^"']+["']/.test(gradle)) {
  throw new Error('در build.gradle الگوی versionName پیدا نشد؛ قالب Capacitor بررسی شود.')
}

gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode ' + versionCode)
gradle = gradle.replace(/versionName\s+["'][^"']+["']/, 'versionName "' + version + '"')

if (!gradle.includes('signingConfigs {')) {
  const buildTypesMarker = '    buildTypes {'
  if (!gradle.includes(buildTypesMarker)) {
    throw new Error('بخش buildTypes در build.gradle پیدا نشد؛ امضای انتشار اضافه نشد.')
  }

  const signingBlock = [
    '    signingConfigs {',
    '        release {',
    '            storeFile file(System.getenv("ANDROID_KEYSTORE_FILE"))',
    '            storeType "JKS"',
    '            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")',
    '            keyAlias System.getenv("ANDROID_KEY_ALIAS")',
    '            keyPassword System.getenv("ANDROID_KEY_PASSWORD")',
    '        }',
    '    }',
    '',
    ''
  ].join('\n')
  gradle = gradle.replace(buildTypesMarker, signingBlock + buildTypesMarker)
}

const buildTypesIndex = gradle.indexOf('    buildTypes {')
if (buildTypesIndex < 0) {
  throw new Error('بخش buildTypes در build.gradle پیدا نشد؛ امضای انتشار اضافه نشد.')
}
const beforeBuildTypes = gradle.slice(0, buildTypesIndex)
let buildTypes = gradle.slice(buildTypesIndex)
if (!/signingConfig\s+signingConfigs\.release/.test(buildTypes)) {
  const releaseBlock = /(^        release\s*\{\s*\n)/m
  if (!releaseBlock.test(buildTypes)) {
    throw new Error('بخش buildTypes.release در build.gradle پیدا نشد؛ امضای انتشار اضافه نشد.')
  }
  buildTypes = buildTypes.replace(releaseBlock, '$1            signingConfig signingConfigs.release\n')
}
gradle = beforeBuildTypes + buildTypes

fs.writeFileSync(gradlePath, gradle, 'utf8')
console.log('Android release configured: versionName=' + version + ', versionCode=' + versionCode + ', stable signing enabled.')