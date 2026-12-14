const {test}=require('node:test'),assert=require('node:assert/strict');
const {isGmailReadRequest}=require('../dist/cloud-api/gmail-intent');
test('read intent covers general mailbox queries without hardcoding a sender or credit amount',()=>{
 for(const text of ['kiểm tra gmail của tôi xem có tin nào mới từ openAI về cụ 2500 credits không','Đọc thư Facebook mới gửi cho tôi','Tìm email về lịch thi','Tóm tắt hộp thư hôm nay','Có mail mới không?'])assert.equal(isGmailReadRequest(text),true,text);
 for(const text of ['Soạn email nhờ anh kiểm tra Gmail','Gửi email này','Đọc lại bản nháp','Đọc lại email này','Viết thư trả lời OpenAI','Soạn email cho Lan rằng hãy đọc thư mới','Hủy bản nháp'])assert.equal(isGmailReadRequest(text),false,text);
});
