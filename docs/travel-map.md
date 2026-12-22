# Bản đồ và lộ trình xe máy

Mở nút **Lộ trình xe máy** ở góc phải màn hình khuôn mặt, hoặc **Lộ trình**
trong thanh điều hướng của giao diện chat. Cửa sổ bản đồ chiếm gần toàn màn hình.
Cũng có thể mở `/trip-map.html` trực tiếp trên cùng địa chỉ web VIRA.

Nhờ Bot: “Mở bản đồ”, “Tìm đường xe máy từ VKU Đà Nẵng đến cầu Rồng Đà Nẵng”,
“Xe tôi tốn 2,2 lít/100 km, dùng giá xăng 23.000 đồng/lít”. Tool `travelMap`
search trả các địa điểm thật; khi tên mơ hồ, Bot phải hỏi chọn địa điểm thay vì
bịa tọa độ. Chỉ gửi sự kiện mở đến trình duyệt đang kết nối, không khẳng định
người dùng đã nhìn thấy nếu họ chưa mở web.

## Tìm và xem tuyến

- Tìm riêng A và B, rồi chọn kết quả. Không tự tìm theo từng phím gõ.
- Hoặc dùng nút A/B trên bản đồ rồi chạm để đặt điểm. Không cần cấp GPS.
- Bấm **So sánh tuyến đường**. Chọn thẻ tuyến hoặc đường vẽ để xem rõ.
- **Giả định tính tiền xăng** cho sửa mức tiêu hao và giá xăng. Mặc định 2 lít/
  100 km và 25.000 đ/lít là số mẫu, không phải giá nhiên liệu trực tiếp.
- Có thể thêm khoản phí khác đã biết cho từng tuyến. Ô trống nghĩa là chưa biết,
  không có nghĩa đã xác nhận bằng 0. Các tuyến xếp theo xăng + phí đã nhập;
  các chi phí chưa biết vẫn bị loại khỏi phép tính.

Tiền xăng = km × (lít/100 km) / 100 × đ/lít. Mô hình chưa mô phỏng kẹt xe,
độ dốc, tốc độ, thói quen lái, vé phà, gửi xe hoặc giá thu phí thực tế.
“Thấp nhất” chỉ đúng giữa các tuyến nhận được và những giả định/chi phí đã nhập.
Chỉ có một tuyến thì UI nói rõ không có nhiều phương án để so sánh.

## Dịch vụ và tài nguyên

Leaflet 1.9.4 được giữ cục bộ (BSD-2-Clause, đã kiểm tra SHA512 từ npm chính
thức). Bản đồ nền từ OpenStreetMap, tìm tên bằng Photon, đường đi bằng Valhalla
FOSSGIS. Không có Google Maps, khóa API trả phí, hay OpenAI web search.
Bot vẫn dùng nhà cung cấp LLM cấu hình sẵn để hiểu câu nói như các công cụ khác.

Chỉ hỗ trợ xe máy phổ thông (`motor_scooter`, tốc độ mô hình 50 km/h), không
giả lập xe máy bằng tuyến ô tô/xe đạp. Valhalla nhận `exclude_highways=true`,
`use_highways=0`, `use_tolls=0`, `use_tracks=0`. Mỗi lần lập tuyến lấy một lượt
phương án tiêu chuẩn và một lượt tìm theo khoảng cách (`shortest=true`); sau đó
loại tuyến có `has_highway` khác `false`, loại hình tuyến trùng và xếp theo xăng.
`shortest` không phải bằng chứng tối ưu toàn cục. Dữ liệu/biển báo có thể thay
đổi; người đi vẫn phải quan sát biển báo thực tế. Ưu tiên ít phí không đảm bảo
không qua trạm thu phí. Không điều khiển động cơ hay bản đồ robot.

Đây là các dịch vụ công cộng phù hợp sử dụng cá nhân thỉnh thoảng, không có SLA
hay cam kết miễn phí vô hạn. Tên địa điểm/tọa độ được gửi cho bên cung cấp dịch
vụ; trình duyệt tải ảnh bản đồ trực tiếp từ máy chủ tiles. Không tải bản đồ hàng
loạt/offline, không vượt CAPTCHA. Giữ attribution và liên kết sửa bản đồ.

Biến môi trường (không cần đặt khi dùng mặc định):

```dotenv
TRAVEL_MAP_ENABLED=true
TRAVEL_GEOCODER_URL=https://photon.komoot.io/api/
TRAVEL_ROUTING_URL=https://valhalla1.openstreetmap.de/route
TRAVEL_TILE_URL=https://tile.openstreetmap.org/{z}/{x}/{y}.png
```

Có thể thay các endpoint bằng máy chủ Photon/Valhalla/tile tương thích do mình
vận hành; giao diện giữ credit OpenStreetMap, thêm credit nếu nhà cung cấp khác
yêu cầu. Mỗi origin có giới hạn 1 lượt/1,1 giây trong tiến trình, gom yêu cầu
trùng và cache RAM tối đa 60 phản hồi trong 1 giờ. Hàng chờ tối đa 6 yêu cầu;
timeout từng lượt 20 giây, dữ liệu tối đa 4 MB. Không ghi bản đồ hay các truy vấn
riêng từ trang này xuống ổ gốc/USB. Lưu RAM tối đa 12 lộ trình, hết hạn truy cập
sau 30 phút; khởi động lại cần tìm tuyến lại. Nếu yêu cầu bằng chat, nội dung chat
vẫn theo cơ chế lưu trữ hội thoại USB hiện có.

API `/api/travel/` dùng xác thực web hiện có, chặn web công khai không mật khẩu,
kiểm tra Origin/JSON khi POST và trả `Cache-Control: no-store`. URL dịch vụ chỉ
đọc từ cấu hình của chủ máy, không cho client chọn URL tùy ý.

## Kiểm tra

```bash
npm run build
MEMORY_ARCHIVE_DIR= node --test test/travel-map.cjs
TMPDIR=/dev/shm node test/travel-map-panel.cjs
```

Các bài kiểm tra dùng dữ liệu giả, không gọi dịch vụ công cộng hay kho ký ức.

Tài liệu nhà cung cấp:
- https://valhalla.github.io/valhalla/api/route/api-reference/
- https://valhalla.openstreetmap.de/
- https://github.com/komoot/photon#demo-server
- https://operations.osmfoundation.org/policies/tiles/
