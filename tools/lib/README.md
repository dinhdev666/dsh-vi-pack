# tools/lib — helper dùng chung

Các module ESM nhỏ được mọi script trong `tools/` sử dụng. Mục đích là mỗi đoạn logic chỉ nằm ở **một** nơi duy nhất: phần mà hai script cùng cần sẽ đặt ở đây, thay vì sao chép lặp lại. Chỉ dùng `node:` builtins — bản thân `tools/` không có dependency (chỉ bước build bundle cần `typescript`, là devDependency).

Các module viết bằng **TypeScript** (`.ts`): Node 22.18+ chạy trực tiếp nhờ type stripping, không cần bước build. Vì vậy import phải ghi đúng đuôi `.ts` (`from '../lib/repo.ts'`), chỉ dùng cú pháp type xoá được theo `erasableSyntaxOnly` (không `enum`, không `namespace`), và type-only import dùng `import type`. Mỗi module còn export các `interface`/`type` mô tả dữ liệu của nó (ví dụ `ManifestEntry`, `MetaSource`, `Value`, `AsarNode`) để script dùng lại thay vì tự định nghĩa.

| Module | Export | Công dụng |
|---|---|---|
| `repo.ts` | `repoPath()`, `readJson()`, `writeJson()`, `loadManifest()`, `extractPath()`, `packsPath()`, `metaPath()`, `ManifestEntry`, `ManifestFileEntry` | Xác định gốc kho, đọc/ghi JSON theo quy tắc hygiene của repo (thụt lề 2 khoảng trắng, đúng 1 dòng trống cuối), manifest namespace, và helper thư mục `extract/`, `vi-packs/`, `vi-meta/`. |
| `text.ts` | `placeholders()`, `placeholderNames()`, `placeholderKey()`, `stripPlaceholders()`, `CJK_VI`, `CJK_META` | Trích xuất placeholder (`{name}`, `{{x}}`) dùng chung cho validator, builder và bước dựng dataset; `placeholderNames()` là biến thể chỉ nhận `{name}` của văn bản Host. Hai hằng CJK **khác nhau có chủ đích** (`validate/vi` bắt đầu ở U+3000, `validate/meta` còn chặn CJK radicals từ U+2E80); không hợp nhất chúng. |
| `meta.ts` | `loadMetaSource()`, `loadHostTextSource()`, `listMetaParts()`, `readMetaPart()`, `readHostTextPart()`, `readMetaTranslations()`, `metaCoverage()`, `hostTextCoverage()`, `HOST_TEXT_FILE` | Nguồn lớp phủ: `extract/meta.json` + các tệp phần `vi-meta/packages-*.json` (đã sắp xếp), và `extract/host-text.json` + `vi-meta/host-text.json`; đồng thời trả về độ phủ (gói thiếu bản dịch, hai gói chung một câu tiếng Anh nhưng dịch khác nhau, văn bản Host thiếu hoặc lỗi thời) để `build/` và `validate/` dùng chung. |
| `bundle-text.ts` | `readBinding()`, `languageMaps()`, `Value`, `LanguageMap` | Đọc language map nằm trong bundle JavaScript của bản dựng DSH đã cài (văn bản hiển thị gói, lý do phê duyệt): tokenizer chịu được mã đã minify, bộ khớp ngoặc, và bộ đọc binding `const NAME = …`. |
| `bundle.ts` | `BUNDLE_DIR`, `SRC_DIR`, `ROOT_MANIFEST`, `BUNDLE_MANIFEST`, `readRootManifest()`, `readBundleManifest()` | Thư mục bundle phát hành (`plugin/`), thư mục nguồn TypeScript (`src/`) và hai manifest: `package.json` ở gốc kho (cài qua URL Git thuần) và `plugin/package.json` (cài qua spec thư mục con `<url>#path:/plugin`). |
| `asar.ts` | `requireAppAsar()`, `UPSTREAM_ROOTS`, `openAsarArchive()`, `AsarNode`, `AsarArchive` | Định vị bản dựng DSH đã cài (`DSH_APP_ASAR`, rồi đường dẫn mặc định Windows/macOS), kiểm tra thoát khi thiếu, các gốc `node_modules/@deepseek-ai` / `dsh/node_modules/@deepseek-ai` mà script trích xuất duyệt, và đọc tệp từ `app.asar` bằng `node` thuần. |

Quy ước:

- Không chạy tác dụng phụ khi import — script trích xuất có thể được import dưới runtime Electron-as-node; `requireAppAsar()` chỉ dò filesystem khi được gọi.
- Mọi module tự xác định đường dẫn từ vị trí của chính nó, nên checkout có thể ở bất kỳ đâu và công cụ chạy từ mọi thư mục.
- Thông báo lỗi và mã thoát thuộc về script sở hữu lệnh; helper không in ra.