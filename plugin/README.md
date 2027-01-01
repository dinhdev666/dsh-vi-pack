# Gói ngôn ngữ Tiếng Việt cho DeepSeek Harness

Thêm `Tiếng Việt (vi)` vào **Settings → General → Language** và Việt hoá DeepSeek Harness bằng từ điển Tiếng Việt cho tất cả 92 namespace locale mà Harness phát hành (5.638 khóa, đối chiếu DSH 0.4.1-alpha.1), cùng 319 tiêu đề và 126 mô tả gói hiển thị trong danh sách plugin, và 4 lời nhắc phê duyệt mà Host gửi kèm yêu cầu quyền.

- **Gói client:** `client.js` đăng ký `vi` qua `ctx.locale.addLanguage`, nạp chunk dữ liệu
  `client.data.<revision>.js` bằng `require.async`, sau đó đăng ký một từ điển cho mỗi namespace bằng
  `ctx.locale.register(ns, 'vi', dict)`, rồi bọc `ctx.locale.resolveText` để tiêu đề/mô tả gói đã cài
  và lời nhắc phê duyệt của Host được hiển thị bằng Tiếng Việt khi `vi` đang hoạt động. Các từ điển
  locale không bao phủ phần văn bản này: Host dựng nó từ `locale/en.json` của từng gói (hoặc từ yêu cầu
  quyền), nên gói ngôn ngữ mang bản dịch theo và khớp dựa trên văn bản tiếng Anh gốc. Lời nhắc phê duyệt
  có nội suy giá trị (chế độ quyền sandbox, lý do, v.v.) được khớp theo khuôn mẫu để giữ nguyên giá trị
  động trong khi dịch phần khung.
- **Dự phòng:** `en`. Mọi khóa hoặc văn bản gói chưa được gói ngôn ngữ bao phủ sẽ giải thành tiếng Anh,
  nên giao diện không bao giờ hiển thị khóa thô. Nếu chunk dữ liệu không nạp được, gói vẫn khởi động:
  ngôn ngữ `vi` vẫn được đăng ký, không từ điển nào được thêm và mọi khóa rơi về tiếng Anh (kèm một
  cảnh báo trong console). Payload chunk cũng được kiểm tra hình dạng trước khi đăng ký; chunk trả
  `undefined`, `null`, sai kiểu hoặc thiếu bản đồ dữ liệu được xử lý như lỗi nạp và chỉ cảnh báo một lần.
  Một template Host không dùng được (ví dụ placeholder trùng tên) bị bỏ qua kèm cảnh báo thay vì làm
  hỏng toàn bộ `apply`. Mỗi lần materialize giữ state riêng; lớp phủ `resolveText` chỉ khôi phục khi nó
  vẫn là wrapper đang hoạt động, không ghi đè wrapper của plugin khác và xóa own property khi dispose
  nếu phương thức gốc nằm trên prototype.
- **Phần Host:** `index.js` cố ý để trống; toàn bộ hành vi nằm ở phía trình duyệt.

## Bố cục

| Đường dẫn | Mục đích |
|---|---|
| `package.json` | Manifest gói (`dsh.bundle.patch`, `dsh.client`); cũng là giao diện cài đặt của spec thư mục con (`<repository-url>#path:/plugin`) |
| `cordis.patch.yml` | Bản vá loader chèn mục `dsh-vi-pack` |
| `index.js` | Phần Host (không làm gì), **sinh tự động** từ `src/index.ts` |
| `client.js` | Gói trình duyệt được sinh ra: mã nguồn bundle, nạp chunk dữ liệu rồi đăng ký `vi` |
| `client.data.<revision>.js` | Chunk dữ liệu dịch (**sinh tự động**): toàn bộ từ điển Tiếng Việt, tên/mô tả gói và văn bản Host; tên tệp mang revision nội dung nên đổi dữ liệu là đổi tên |
| `locale/<ngôn-ngữ>.json` | Tiêu đề/mô tả hiển thị trong danh sách plugin: một tệp cho mỗi ngôn ngữ DSH hỗ trợ (`de`, `en`, `es`, `fr`, `ja`, `pt`, `ru`, `zh`) cùng `vi`; `title` của mọi tệp là `DSH Vi Pack` |
| `icon.svg` | Biểu tượng gốc của gói |

## Cài đặt

Gói có hai giao diện cài đặt, và DSH đọc giao diện mà đích cài đặt chọn:

| Đích | Manifest | Ghi chú |
|---|---|---|
| `https://github.com/dinhdev666/dsh-vi-pack` | `package.json` ở gốc kho | Cài toàn bộ kho; manifest gốc khai báo `dsh.bundle` trỏ tới `plugin/cordis.patch.yml` và xuất các tệp của thư mục này |
| `https://github.com/dinhdev666/dsh-vi-pack#path:/plugin` | `plugin/package.json` | Chỉ cài thư mục này, nên lượt tải nhỏ hơn |

Cả hai manifest mô tả cùng một gói: tên, phiên bản, mô tả, `type`, `keywords` và `dsh.client` phải đồng
bộ (validator kiểm tra các trường này), `engines.node` cũng phải đồng bộ bằng tay; các cặp `exports` phải
tương ứng sau khi thêm tiền tố `plugin/`, mọi mẫu wildcard phải khớp tệp thật, và `files` phải phủ các
artifact bắt buộc (kể cả chunk dữ liệu và đủ bộ locale). `node tools/validate/manifest.ts` kiểm tra các
trường đồng bộ, exports, files, điểm vào module, patch nạp và bộ locale, thất bại khi chúng lệch.

Mỗi manifest cũng cần một điểm vào module ở gốc của nó (`main`, hoặc `index.js` bên cạnh manifest). Loader giải quyết module gói theo cách CommonJS (gốc gói, rồi `index.js`), nên manifest gốc chỉ có `exports` sẽ cài được nhưng kích hoạt thất bại với `failed to import: ... /index.js`.

Nguồn của gói là TypeScript, nằm ở `src/` của kho: `src/client.ts` (nửa browser), `src/index.ts` (nửa
Host) và `src/types.d.ts` (khai báo kiểu dùng chung). `tsc` biên dịch `src/` ra `.tmp/dist/`, rồi
`tools/build/client.ts` ghép dữ liệu dịch vào và ghi ra ba tệp trong thư mục này: `client.js`,
`client.data.<revision>.js` và `index.js`. Vì vậy
`plugin/index.js`, `plugin/client.js` và chunk dữ liệu là **JavaScript build ra**, không phải
TypeScript: Loader của
Host nạp trực tiếp entry của bundle (nên `index.js` giữ `export`), còn `@deepseek-ai/dsh-client-modules`
ghép `client.js` vào một classic script chung (nên `client.js` không được có `import`/`export` ở top
level) và chỉ nạp chunk có tên dạng `client.<tên>.js`. `tools/build/client.ts` và `tools/test/client.ts` đều kiểm
tra các điều kiện đó. Phần mã client còn được bọc trong một phạm vi hàm riêng để có thể chạy lại an
toàn khi HMR hoặc khi gỡ/cài lại plugin trong trang đang mở, không để lại khai báo toàn cục.

## Tạo lại

`client.js`, `client.data.<revision>.js` và `index.js` được sinh ra từ `src/*.ts` cùng các nguồn bản
dịch; **không chỉnh tay**.

```bash
npm install                       # một lần: typescript + @types/node (devDependencies)
node tools/validate/meta.ts       # độ phủ tiêu đề/mô tả gói và văn bản Host trong vi-meta/
node tools/validate/vi.ts         # kiểm tra khớp khóa, placeholder, CJK, định dạng
node tools/validate/manifest.ts   # hai manifest, exports, files và locale vẫn mô tả một gói
node tools/validate/json.ts       # JSON chuẩn 2 khoảng trắng, LF, newline cuối, không khóa trùng
node tools/build/client.ts        # biên dịch src/, đọc vi-packs/*.json và vi-meta/*.json, ghi ba artifact
node tools/test/client.ts         # giả lập dịch vụ locale của Client và chạy entry, chunk và phần Host
npm test                          # unit test tools/test/*.test.ts + smoke test artifact
npm run verify                    # chuỗi trước khi push: typecheck → validate → build → test → audit
node tools/audit/vi.ts --strict   # soát chất lượng bản dịch, trả mã lỗi khi còn finding cứng
```

`node tools/build/client.ts` từ chối build khi thiếu namespace, thiếu/thừa khóa, giá trị rỗng, placeholder
lệch hoặc thiếu bản dịch tên/mô tả gói hay văn bản Host. Cờ `--allow-missing` chỉ nới trường hợp thiếu tệp
`vi-packs/<ns>.json`: namespace đó bị bỏ qua, số namespace bị bỏ qua được đếm trong kết quả build; mọi
kiểm tra khác vẫn là lỗi build.

Quy tắc bản dịch và bảng thuật ngữ nằm trong [`GUIDE.md`](../GUIDE.md).
