const {test}=require('node:test'),assert=require('node:assert/strict');
const {isGmailReadRequest,isZaloOnlyRequest}=require('../dist/cloud-api/gmail-intent');
test('read intent covers general mailbox queries without hardcoding a sender or credit amount',()=>{
 for(const text of ['kiểm tra gmail của tôi xem có tin nào mới từ openAI về cụ 2500 credits không','Đọc thư Facebook mới gửi cho tôi','Tìm email về lịch thi','Tóm tắt hộp thư hôm nay','Có mail mới không?'])assert.equal(isGmailReadRequest(text),true,text);
 for(const text of ['Soạn email nhờ anh kiểm tra Gmail','Gửi email này','Đọc lại bản nháp','Đọc lại email này','Viết thư trả lời OpenAI','Soạn email cho Lan rằng hãy đọc thư mới','Hủy bản nháp'])assert.equal(isGmailReadRequest(text),false,text);
});
test('explicit Zalo requests are separated while mixed email/Zalo requests retain conversational routing',()=>{
 assert.equal(isZaloOnlyRequest('Gửi nhứng thông tin này đén My Document của Zalo'),true);
 assert.equal(isZaloOnlyRequest('Gửi phần giải thích vừa rồi vào My Documents'),true);
 assert.equal(isZaloOnlyRequest('Gửi email cho student@example.com hướng dẫn dùng Zalo'),false);
 assert.equal(isZaloOnlyRequest('Soạn thư giới thiệu Zalo'),false);
 assert.equal(isZaloOnlyRequest('Chào bạn'),false);
});

require('node:test').test('Vietnamese thử/thứ/thu nhập are not mailbox requests',()=>{
 const assert=require('node:assert/strict');const {isGmailReadRequest}=require('../dist/cloud-api/gmail-intent');
 for(const text of ['Đây là kiểm tra lưu hội thoại. Dự án kiểm thử tên VIRA.', 'Kiểm tra thứ tự bước làm robot', 'Xem thu nhập năm nay'])assert.equal(isGmailReadRequest(text),false,text);
 assert.equal(isGmailReadRequest('Kiểm tra thư mới giúp tôi'),true);
 assert.equal(isGmailReadRequest('doc thu moi'),true);
});
