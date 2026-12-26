# extract/reference/

Bản sao tham chiếu (chỉ đọc) của các bundle web client upstream của DeepSeek Harness, được trích ra từ `app.asar` của bản dựng DSH đã cài và giữ lại **chỉ cho maintainer**. Không có phần nào trong pipeline đọc chúng.

- **Không được `tools/` tạo lại.** `tools/extract/dicts.ts`, `tools/extract/packages.ts` và `tools/extract/host-text.ts` đọc trực tiếp `app.asar` và chỉ ghi output của chính chúng; không script nào sinh, kiểm tra hay diff thư mục này. Để làm mới, hãy sao chép lại các đường dẫn trong archive dưới đây từ `app.asar` mới hơn.
- **Không chỉnh sửa.** Coi mỗi tệp là snapshot đóng băng của bundle upstream tại phiên bản tham chiếu **DSH 0.4.0-alpha.2** (theo bản dựng đã cài dùng để đối chiếu; trường `version` trong các bản dump `package.json` phản ánh phiên bản gói upstream tương ứng).
- Các bản sao `.txt` trùng nội dung (`locale-client.txt` có dòng header `SIZE=…`, `module-loader.txt` là bản cắt ngắn của `client-modules-client.js`) đã bị xoá trong lần tái tổ chức tạo thư mục này; bảng dưới chỉ liệt kê các bản còn lại.
- Bản dump `README.md` của upstream được đặt tên `client-modules-upstream.md` để mọi tệp `README.md` do dự án tự viết đều là tiếng Việt; nội dung bên trong vẫn giữ nguyên tiếng Anh vì đó là tài liệu gốc của gói upstream.

## Nội dung

Đường dẫn upstream tính từ gốc `app.asar`.

| Tệp | Đường dẫn upstream (dưới `dsh/node_modules/@deepseek-ai/`) | Byte | Mô tả |
|---|---|---:|---|
| `locale-client.js` | `dsh-client-locale/lib/client.js` | 50716 | Bundle trình duyệt của plugin locale (`@deepseek-ai/dsh-client-locale`): đăng ký `window.__ModuleLoader__.load` cung cấp dịch vụ locale, từ điển tích hợp và UI chọn ngôn ngữ cho web GUI — điểm mà gói `vi` cắm vào. |
| `client-modules-client.js` | `dsh-client-modules/lib/client.js` | 40813 | Nửa phía trình duyệt của hệ thống client-module plugin: phân tích `window.__DSH_BOOT__`, duyệt đồ thị boot và nạp bundle plugin theo kiểu lazy. |
| `client-modules-host.js` | `dsh-client-modules/lib/index.js` | 58872 | Nửa phía Host của cùng gói: quét khai báo `dsh.client` đã bật, dựng đồ thị boot và phục vụ bundle plugin qua `/plugins`. |
| `client-modules-upstream.md` | `dsh-client-modules/README.md` | 31903 | Tài liệu tham chiếu upstream của gói (phần tiếng Anh, giữ nguyên không dịch) mô tả hệ thống client-module. |
| `chat-package.json` | `dsh-client-ui-chat/package.json` | 4482 | `package.json` của `@deepseek-ai/dsh-client-ui-chat` (gói client chat/hội thoại): exports, dependencies. |
| `locale-package.json` | `dsh-client-locale/package.json` | 2130 | `package.json` của `@deepseek-ai/dsh-client-locale` (plugin locale): điểm vào và dependencies. |

## Nguồn gốc

Sao chép từ `app.asar` đã cài (bản cài mặc định Windows/macOS, hoặc đường dẫn do `DSH_APP_ASAR` chỉ định).

Các tệp là snapshot, **không phải** chế độ xem trực tiếp: sau khi DSH cập nhật, hãy sao chép lại các đường dẫn archive ở trên trước khi tin dùng chúng. (Ghi chú lịch sử: bộ dump trước đó được đối chiếu với DSH 0.2.1-rc.2, rồi 0.2.2-rc.1, 0.2.2-rc.3, 0.2.2-rc.5, 0.3.0-rc.1, 0.3.0-rc.2, 0.3.0-rc.4 và 0.4.0-alpha.1; khi làm mới từ bản dựng mới, cập nhật phiên bản tham chiếu và kiểm chứng byte-for-byte.)
