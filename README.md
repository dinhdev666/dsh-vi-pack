# DSH Vi Pack

Gói ngôn ngữ tiếng Việt cho **DeepSeek Harness (DSH)**: thêm `Tiếng Việt (vi)` vào
**Settings → General → Language** và dịch giao diện bằng bộ từ điển phủ toàn bộ namespace locale
mà Harness phát hành.

- **92 namespace, 5.638 khóa** trên 78 gói client của DSH.
- **319 tiêu đề và 126 mô tả gói** đã dịch cho danh sách plugin: **Plugin Manager** (kể cả mục
  *More* của các gói chưa cài) và **Settings → Plugins → Built-in plugins**. Phần chữ này do Host
  dựng từ `locale/en.json` của từng gói nên không nằm trong namespace nào; gói ngôn ngữ bổ sung bản
  dịch trong `vi-meta/` và phủ lên `ctx.locale.resolveText`.
- **4 lời nhắc phê duyệt** (nâng quyền sandbox, kể cả theo host/thư mục, và ủy quyền tự động không chạy được) cũng đã dịch: đây
  là chữ do Host gửi kèm yêu cầu phê duyệt dưới dạng `en`/`zh`, nên bản dịch nằm trong
  `vi-meta/host-text.json` và được phủ qua cùng entry point đó.
- **Fallback `en`**: khóa nào chưa dịch sẽ hiển thị tiếng Anh, giao diện không bao giờ lộ khóa thô.
- **Plugin DSH chuẩn**: `@dinhdev666/dsh-vi-pack`, nửa browser đăng ký ngôn ngữ qua `ctx.locale.addLanguage`,
  từng namespace qua `ctx.locale.register(ns, 'vi', dict)`, và tên/mô tả gói qua lớp phủ
  `ctx.locale.resolveText`; nửa host là no-op.

## Cấu trúc dự án

| Đường dẫn | Nội dung |
|---|---|
| `extract/` | Dữ liệu trích xuất từ DSH chỉ dùng cho pipeline: `en/<namespace>.json` (nguồn chuẩn), `manifest.json`, `meta.json` (tên/mô tả gói), `host-text.json` (lời nhắc phê duyệt), `dicts-v2.json`, `summary-v2.txt`, `validation.txt` |
| `extract/reference/` | Bản dump bundle gốc của DSH để tham chiếu khi bảo trì (`README.md` của thư mục này giải thích nguồn gốc); không sinh tự động, không script nào đọc |
| `vi-packs/` | **Bản dịch tiếng Việt** — 92 tệp JSON cùng tên, cùng thứ tự khóa với `extract/en/` |
| `vi-meta/` | **Bản dịch phần chữ Host không đi qua namespace** — `packages-*.json` (tên/mô tả gói, khóa theo tên gói, đối chiếu `extract/meta.json`) và `host-text.json` (lời nhắc phê duyệt, khóa theo câu tiếng Anh, đối chiếu `extract/host-text.json`) |
| `plugin/` | Plugin đóng gói để cài vào DSH: `client.js`, `client.data.<revision>.js` (chunk dữ liệu dịch) và `index.js` (sinh tự động), `cordis.patch.yml`, `locale/*.json`, `icon.svg` |
| `src/` | **Nguồn TypeScript của bundle** — `client.ts` (nửa browser), `index.ts` (nửa Host), `types.d.ts` (khai báo kiểu dùng chung); `tsc` biên dịch ra `.tmp/dist/` rồi `tools/build/client.ts` ghi ba artifact vào `plugin/` |
| `package.json` | Manifest cài đặt ở **gốc repository** — mặt cài đặt của địa chỉ Git thuần: khai báo `dsh.bundle` trỏ vào `plugin/cordis.patch.yml` và `exports` trỏ vào `plugin/`; giữ đồng bộ tên, version, mô tả, `type`, `keywords`, `dsh.client` và `engines` với `plugin/package.json` (validator kiểm tra tên/version/mô tả/`type`/`keywords`/`dsh.client`, còn `engines` phải tự đồng bộ) |
| `tsconfig.json` / `tsconfig.build.json` | Cấu hình TypeScript: `tsconfig.json` là cấu hình typecheck (`npm run typecheck`, chạy trên `tools/` và `src/`), `tsconfig.build.json` là cấu hình emit mà `tools/build/client.ts` dùng để biên dịch `src/` ra `.tmp/dist/` |
| `package-lock.json` | Khóa phiên bản `typescript` và `@types/node` (devDependencies) để `npm install` cho ra cùng một bản build |
| `.gitignore` / `.gitattributes` | Bỏ qua `.tmp/`, `node_modules/` và rác OS/editor; cố định line ending LF cho toàn bộ tệp để pack, tool và validator không lệch nhau giữa các nền tảng |
| `tools/` | Toàn bộ pipeline, chia theo vai trò: `extract/` (trích xuất + dựng dataset), `build/` (sinh bundle), `validate/` (kiểm tra cứng), `audit/` (soát mềm), `test/` (unit test + smoke test), `check/` (so drift upstream), `report/` (báo cáo độ phủ), `release/` (bump version), `lib/` (helper dùng chung) |
| `tools/lib/` | Helper dùng chung của `tools/`: gốc repo, đọc/ghi JSON an toàn và ghi atomic (`repo.ts`), regex placeholder/CJK và từ kỹ thuật (`text.ts`), dữ liệu `vi-meta`, kiểm tra và độ phủ bản dịch (`meta.ts`), đọc `app.asar` có kiểm tra header và đóng fd (`asar.ts`), thư mục bundle và hai manifest (`bundle.ts`), đọc bản đồ ngôn ngữ trong bundle JavaScript (`bundle-text.ts`), parser literal JavaScript (`js-literal.ts`), CLI dùng chung (`cli.ts`), kiểm tra JSON hygiene (`json-hygiene.ts`), kiểm tra tiêu đề commit (`commits.ts`), allowlist biến thể dịch (`variants.ts`), so sánh snapshot upstream (`upstream.ts`), semver (`release.ts`) |
| `translation-variants.json` | Allowlist các biến thể dịch theo ngữ cảnh đã được chấp nhận cho `tools/audit/consistency.ts` (kèm lý do); biến thể mới ngoài danh sách làm audit `--strict` thất bại |
| `GUIDE.md` | Quy tắc dịch, định dạng, glossary thuật ngữ thống nhất |
| `AGENTS.md` | Quy ước cho agent lập trình làm việc trong repo này |
| `CONTRIBUTING.md` | Hướng dẫn đóng góp |
| `LICENSE` | Giấy phép MIT |

## Cài đặt

### Qua Plugin Manager (khuyên dùng)

Trong giao diện DSH, mở **Plugins → Add plugin** và dán địa chỉ repository:

```
https://github.com/dinhdev666/dsh-vi-pack
```

DSH chạy `pnpm add` với địa chỉ đó, nên **`package.json` ở gốc repository** chính là thứ được đọc:
nó khai báo `dsh.bundle` (trỏ vào `plugin/cordis.patch.yml`) và `exports` (trỏ vào `plugin/`), nên
DSH cài được đúng một bundle, tự thêm vào danh sách bundle của profile và kích hoạt nó. Sau khi cài,
tải lại trang (Cmd/Ctrl+R), mở **Settings → General → Language** và chọn **Tiếng Việt**.

Muốn nâng cấp sau khi có bản mới: gỡ bundle trong Plugin Manager rồi cài lại.

> Cài bằng địa chỉ repository thuần sẽ tải **cả repository** (kèm `extract/`, `vi-packs/`, `tools/`).
> Nếu chỉ muốn phần cài gọn, dùng spec trỏ thẳng vào thư mục bundle:
> `https://github.com/dinhdev666/dsh-vi-pack#path:/plugin` — thư mục `plugin/` có manifest riêng
> (`plugin/package.json`) nên cài được như một bundle độc lập.

### Cài thủ công vào profile (khi clone sẵn repo)

Plugin được nạp như một bundle local của DSH profile (ví dụ profile `desktop` tại
`~/.dsh/profiles/desktop`, trên Windows là `%USERPROFILE%\.dsh\profiles\desktop`).

1. Khai báo dependency trỏ tới thư mục plugin trong `package.json` của profile. Dùng đường dẫn
   tương đối (tính từ thư mục profile) để cấu hình chạy được trên cả macOS và Windows:

   ```json
   "dependencies": {
     "@dinhdev666/dsh-vi-pack": "link:../../../dev/dsh-vi-pack/plugin"
   }
   ```

   Ví dụ trên ứng với repo clone tại `~/dev/dsh-vi-pack`; chỉnh lại cho khớp vị trí thật của bạn.
   Trên Windows, nếu repo và profile nằm ở hai ổ đĩa khác nhau thì buộc phải dùng đường dẫn tuyệt
   đối (ví dụ `link:<đường-dẫn-tuyệt-đối-tới-repo>/plugin`).

2. Thêm bundle vào danh sách profile:

   ```json
   "dsh": {
     "profile": {
       "bundles": [
         "@dinhdev666/dsh-vi-pack"
       ]
     }
   }
   ```

3. Khởi động lại DSH, mở **Settings → General → Language** và chọn **Tiếng Việt**.
   Muốn cố định ngôn ngữ, đặt trong `cordis.patch.yml` của profile:

   ```yaml
   - id: locale
     name: "@deepseek-ai/dsh-client-locale"
     config:
       preference: vi
   ```

## Quy trình phát triển

```
DSH đã cài (app.asar)
  ├─ tools/extract/dicts.ts ──► extract/dicts-v2.json, extract/summary-v2.txt
  │    └─ tools/extract/dataset.ts ──► extract/en/*.json, extract/manifest.json, extract/validation.txt
  │         └─ [dịch tay] ──► vi-packs/*.json
  ├─ tools/extract/packages.ts ──► extract/meta.json
  │    └─ [dịch tay] ──► vi-meta/packages-*.json
  └─ tools/extract/host-text.ts ──► extract/host-text.json
       └─ [dịch tay] ──► vi-meta/host-text.json
  src/client.ts, src/index.ts ──(tsc)──► .tmp/dist/
       └─ tools/build/client.ts ──► plugin/client.js + plugin/client.data.<revision>.js + plugin/index.js
  tools/validate/*.ts, tools/audit/*.ts, tools/test/client.ts ──► kiểm tra nguồn dữ liệu và artifact
```

Chỉ cần chạy lại các bước trích xuất khi DSH cập nhật từ điển gốc:

```bash
node tools/extract/dicts.ts      # đọc locale từ bundle DSH đã cài (--asar, --out, --dry-run)
node tools/extract/dataset.ts    # tách extract/en/*.json + manifest.json (--out, --dry-run)
node tools/extract/packages.ts   # đọc tên/mô tả gói vào extract/meta.json (--asar, --out, --dry-run)
node tools/extract/host-text.ts  # đọc lời nhắc phê duyệt vào extract/host-text.json (--asar, --out, --dry-run, --config, --list-unmatched)
```

Hai manifest đều khai báo `engines.node: ">=22.18"`; CI chạy bộ kiểm tra trên Ubuntu với Node 22.18, 24, 26 và thêm một leg Windows (Node 24).
Các script trong `tools/` viết bằng **TypeScript** và chạy trực tiếp bằng Node 22.18+ (bản 24.x/26.x)
nhờ cơ chế type stripping: bản thân tool không cần bước build. Cả ba script trích xuất
(`dicts.ts`, `packages.ts`, `host-text.ts`) đọc `app.asar` bằng Node thuần; dùng `--asar <path>` hoặc
biến môi trường `DSH_APP_ASAR` khi DSH nằm ngoài đường dẫn mặc định.
Riêng bundle thì có build: `src/*.ts` là nguồn TypeScript của gói, được `tsc` biên dịch ra `.tmp/dist/`
rồi `tools/build/client.ts` ghép dữ liệu dịch vào để ghi ra `plugin/client.js`,
`plugin/client.data.<revision>.js` (chunk dữ liệu) và `plugin/index.js`.
Chạy `npm install` một lần để có `typescript` và `@types/node` (devDependencies).
`tsconfig.json` typecheck cả `tools/` và `src/` (`npm run typecheck`); `tsconfig.build.json` là cấu hình
phát artifact của bundle.

Các lệnh dùng hằng ngày (chạy từ thư mục gốc repo):

```bash
node tools/validate/vi.ts                       # toàn bộ 92 namespace
node tools/validate/vi.ts chat conversation     # chỉ định namespace
node tools/validate/meta.ts                     # toàn bộ 319 tiêu đề, 126 mô tả gói, 4 lời nhắc phê duyệt
node tools/validate/meta.ts --partial           # báo phần còn thiếu, không tính là lỗi
node tools/validate/manifest.ts                 # hai manifest, exports, files và locale vẫn mô tả đúng một gói
node tools/validate/json.ts                     # định dạng JSON chuẩn, LF, newline cuối, không khóa trùng
node tools/validate/docs.ts                     # số liệu baseline trong tài liệu khớp snapshot
node tools/validate/commits.ts <range>          # tiêu đề commit theo Conventional Commits trong khoảng revision
node tools/audit/vi.ts --strict                 # soát tiếng Anh sót, glossary, khoảng trắng (cả vi-meta; --meta/--no-meta)
node tools/audit/consistency.ts --strict        # drift dịch giữa các namespace, trừ biến thể đã duyệt; fail cả rule stale
node tools/build/client.ts                      # biên dịch src/ và sinh lại plugin/client.js + plugin/client.data.*.js + plugin/index.js
node tools/test/client.ts                       # smoke test các artifact (entry, chunk, nửa host) với locale service giả lập
npm test                                        # unit test tools/test/*.test.ts + smoke test artifact
npm run verify                                  # chuỗi kiểm tra trước khi push: typecheck → validate → build → test → audit
node tools/check/upstream.ts                    # so snapshot extract/ với bản DSH đang cài (không sửa repo)
node tools/report/coverage.ts                   # báo cáo độ phủ dịch (--json, --markdown, --out, --check)
node tools/release/bump.ts patch --dry-run      # xem trước bump version ở hai manifest + package-lock
npm run typecheck                               # tsc --noEmit cho tools/ và src/
```

`tools/build/client.ts` mặc định từ chối build khi thiếu namespace, thiếu/thừa khóa, giá trị rỗng,
placeholder lệch so với bản tiếng Anh, hoặc khi một gói đang có trong DSH chưa có tên/mô tả tiếng Việt.
Cờ `--allow-missing` chỉ nới đúng trường hợp thiếu tệp pack của namespace (`vi-packs/<ns>.json`):
namespace đó được bỏ qua và số namespace bị bỏ qua được đếm trong kết quả build; thiếu khóa, placeholder
lệch, giá trị rỗng, thiếu tên/mô tả gói hay thiếu văn bản Host vẫn là lỗi build. CI luôn build không cờ
này rồi kiểm tra worktree sạch (`git status --porcelain`), nên artifact mới hoặc chưa theo dõi cũng làm CI fail.
`tools/test/client.ts` nạp `plugin/client.js` và chunk `plugin/client.data.<revision>.js` trong `node:vm` và
`plugin/index.js` như một module, kiểm tra hình dạng artifact (nửa client là classic script, nửa host là
module, không còn TypeScript), số namespace, số khóa từng namespace, ngôn ngữ dự phòng, lớp phủ tên/mô tả
gói, việc dọn dẹp effect, chunk sai/hỏng lùi về tiếng Anh với đúng một cảnh báo, template Host lỗi bị bỏ qua
mà không làm hỏng `apply`, wrapper `resolveText` khôi phục hợp tác khi dispose, và hai instance tải đồng
thời giữ state riêng. `npm test` chạy thêm toàn bộ unit test trong `tools/test/*.test.ts`: parser
literal/bundle (`js-literal`, `bundle-text`), JSON hygiene, `repo`/`asar`, `meta`, build safety,
release/coverage report, commit message, upstream snapshot, allowlist biến thể, `text`/`cli`, extractor
và các nhánh lỗi của validator/audit (placeholder, CJK, trùng tiếng Anh, thiếu pack, JSON hỏng, BOM...).

## Chất lượng bản dịch

- `tools/validate/vi.ts` — lỗi cứng: key parity, placeholder, ký tự CJK, khoảng trắng thừa, giá trị
  trùng tiếng Anh; cảnh báo: thứ tự khóa, số dòng, marker Markdown, độ dài.
- `tools/validate/meta.ts` — lỗi cứng: gói trong DSH chưa có tên/mô tả, khóa lạ hoặc trùng, ký tự CJK,
  hai gói dùng chung một chuỗi tiếng Anh nhưng dịch khác nhau, và lời nhắc phê duyệt thiếu bản dịch,
  sai placeholder hoặc không còn trong bản trích xuất.
- `tools/validate/manifest.ts` — lỗi cứng: `package.json` ở gốc kho và `plugin/package.json` phải mô tả
  cùng một gói (tên, version, mô tả, `type`, `keywords`, `dsh.client`), các cặp export tương ứng giữa
  hai manifest, mọi `exports`/`dsh.bundle.patch` trỏ tới đường dẫn hoặc mẫu wildcard có tệp thật, `files`
  phủ đủ artifact bắt buộc (kể cả chunk dữ liệu), mỗi manifest phải có điểm vào module ở gốc của nó, và
  `plugin/locale/*.json` phải đủ bộ ngôn ngữ với `meta.title`/`meta.description`.
- `tools/validate/json.ts` — lỗi cứng: JSON không đúng định dạng chuẩn 2 khoảng trắng/LF/một newline cuối,
  có BOM/tab/khoảng trắng thừa hoặc khóa trùng trong cùng object.
- `tools/validate/docs.ts` — lỗi cứng: baseline trích trong tài liệu lệch snapshot (namespace, khóa, số gói
  client, tiêu đề/mô tả gói kể cả số chuỗi tiếng Anh phân biệt, lời nhắc Host, `appVersion`), số namespace
  trong mô tả của cả hai manifest, các lệnh bắt buộc trong tài liệu, và danh sách tính năng không song song
  giữa các tệp `plugin/locale/*.json`.
- `tools/audit/vi.ts` — soát mềm cả `vi-packs/` lẫn `vi-meta/`: cụm tiếng Anh còn sót, lệch glossary, lỗi
  khoảng trắng, chuỗi ASCII không dấu đáng ngờ (bucket tư vấn). `--strict` fail khi còn finding thuộc
  English/glossary/spacing; token kỹ thuật và code span không bị tính nhầm. Truyền namespace chỉ soát các
  pack đó và bỏ qua overlay, trừ khi thêm `--meta`; `--no-meta` luôn bỏ qua overlay (không dùng chung
  được `--meta` và `--no-meta`).
- `tools/audit/consistency.ts` — soát mềm: cùng một câu tiếng Anh nhưng được dịch khác nhau ở các
  namespace; biến thể theo ngữ cảnh đã duyệt nằm trong `translation-variants.json`, `--strict` fail khi
  xuất hiện nhóm drift mới chưa duyệt hoặc còn rule/allowlist không còn dùng (`staleRules`/`unusedAllow`
  trong `--json`). File chuẩn bị từ chối `english` trùng lặp và phần tử `allow` rỗng.
- Quy tắc chi tiết và glossary nằm trong [GUIDE.md](GUIDE.md).

Trạng thái hiện tại: đối chiếu với **DSH 0.4.1-alpha.1** — 92/92 namespace dịch đủ 5.638 khóa;
319/319 tiêu đề, 126/126 mô tả gói và 4/4 lời nhắc phê duyệt đã dịch; `tools/validate/vi.ts`,
`tools/validate/meta.ts`, `tools/build/client.ts` và `tools/test/client.ts` đều qua.

## Ghi chú

- Không sửa tay `plugin/client.js`, `plugin/client.data.*.js` và `plugin/index.js` — cả ba đều sinh từ
  `src/*.ts` cùng `vi-packs/*.json` và `vi-meta/*.json` qua `tools/build/client.ts`. Hành vi bundle viết ở
  `src/`, chữ dịch viết ở `vi-packs/` và `vi-meta/`.
- Ba artifact vẫn là **JavaScript** vì đó là thứ DSH nạp: Loader của Host import trực tiếp
  `plugin/index.js` (giữ `export`), còn `@deepseek-ai/dsh-client-modules` ghép `plugin/client.js` vào
  một classic script chung (không được có `import`/`export` ở top level). `tools/build/client.ts` và
  `tools/test/client.ts` đều kiểm tra các điều kiện này.
- `tools/build/client.ts` bọc phần mã client đã biên dịch cùng hằng `DATA_CHUNK` vào một phạm vi hàm
  riêng. Khi HMR hoặc khi bạn gỡ rồi cài lại plugin ngay trong trang đang mở, DSH chạy lại
  `plugin/client.js` trong cùng global realm; khai báo top-level sẽ đụng tên với lần chạy trước
  (ví dụ `SyntaxError: Identifier 'DATA_CHUNK' has already been declared`) hoặc rò sang bundle khác.
  Vì vậy không bỏ lớp bọc này và không thêm khai báo top-level vào artifact client.
- Dữ liệu dịch nằm trong **chunk riêng** `plugin/client.data.<revision>.js` chứ không nằm trong
  `client.js`: `client.js` chỉ giữ mã nguồn, còn chunk mang toàn bộ 92 namespace và được nạp qua
  `require.async` khi bundle khởi động. Tên chunk mang **revision nội dung** (SHA-1 rút gọn của JSON)
  nên đổi dữ liệu là đổi tên file, tránh việc trình duyệt dùng lại bản cũ trong cache; build tự xoá
  revision trước đó. Nếu chunk không nạp được, gói vẫn chạy: ngôn ngữ `vi` vẫn được đăng ký và mọi
  khóa hiển thị tiếng Anh (kèm một cảnh báo trong console).
- Tên và mô tả gói được tra theo **đúng chuỗi tiếng Anh** mà Host trả về, không theo tên gói: khi DSH
  đổi câu chữ gốc, chạy lại `tools/extract/packages.ts` rồi cập nhật `vi-meta/` (validator sẽ báo gói
  thiếu).
- Bundle client chỉ nạp một lần khi mở trang, nên sau mỗi lần build lại hãy tải lại GUI (Ctrl/Cmd+R)
  để thấy bản dịch mới.
- `tools/**/*.ts` tự suy ra gốc repo từ vị trí script (qua `tools/lib/repo.ts`) nên clone ở đâu cũng
  chạy được và chạy được từ mọi thư mục; helper dùng chung nằm ở `tools/lib/`, các script chỉ giữ
  logic riêng. Các script CLI đều hỗ trợ `--help`, từ chối flag lạ và nhiều script có `--json`. Ba script
  `tools/extract/dicts.ts`, `tools/extract/packages.ts` và `tools/extract/host-text.ts` cần bản DSH đã cài
  nhưng đều chạy bằng Node thuần: tự dò đường dẫn mặc định trên Windows/macOS/Linux (code trong
  `tools/lib/asar.ts`), hoặc nhận `--asar <path>` / biến môi trường `DSH_APP_ASAR`. `tools/check/upstream.ts`
  trích xuất vào thư mục tạm rồi so với `extract/`, không sửa dữ liệu đã commit.
- Tên sản phẩm, thuật ngữ kỹ thuật (`JSON`, `Markdown`, `MCP`, tổ hợp phím, tên model…) được giữ
  nguyên tiếng Anh theo quy ước trong `GUIDE.md`.
- Id row mà bundle chèn vào cây Loader là `dsh-vi-pack` (trước là `locale-vi`); Plugin Manager hiện
  id này trong mục **Thành phần**, và đây là địa chỉ duy nhất để tắt/bật riêng row đó trong
  `cordis.patch.yml` của profile. Nếu bạn đã từng ghi tay `- id: locale-vi` vào profile patch, hãy
  xoá hoặc đổi sang `dsh-vi-pack` — bộ ghép patch của DSH bỏ qua id không khớp và chỉ cảnh báo.

## Phạm vi: những chỗ vẫn là tiếng Anh

Bản dịch phủ toàn bộ chuỗi đi qua hệ thống ngôn ngữ của DSH. Một vài chỗ nằm ngoài hệ thống đó nên
vẫn hiển thị tiếng Anh, kể cả khi chọn tiếng Việt — bản `zh` của DSH cũng vậy:

- Nội dung `SKILL.md` và mô tả kỹ năng do từng gói/gói kỹ năng tự cung cấp: đây là nội dung của
  plugin, không phải chuỗi giao diện.
- Tên và mô tả của plugin bên thứ ba trong chợ plugin: do chỉ mục bên ngoài cung cấp (chỉ hiện tiếng
  Việt nếu chính chỉ mục đó có bản dịch `vi`).
- Màn hình khởi động của shell (`Loading plugins…`, `Failed to load plugins`) vẽ trước khi ngôn ngữ
  được nạp.
- Tên gói, đường dẫn, mã lệnh và tên model luôn giữ nguyên.

## Giấy phép

Phát hành theo [MIT License](LICENSE) © 2026 **Phạm Văn Định**.
