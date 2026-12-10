const {test}=require('node:test');
const assert=require('node:assert/strict');
const {vietnameseInteger,normalizeVietnameseNumbers}=require('../dist/utils/vietnamese-numbers');

test('Vietnamese integer reading handles zero groups and irregular final digits',()=>{
  const cases={
    '0':'không','5':'năm','15':'mười lăm','21':'hai mươi mốt','24':'hai mươi tư',
    '105':'một trăm linh năm','115':'một trăm mười lăm','1005':'một nghìn không trăm linh năm',
    '125000':'một trăm hai mươi lăm nghìn','1000001':'một triệu không trăm linh một',
    '1000000000000':'một nghìn tỷ','00030':'ba mươi',
  };
  for(const [value,words]of Object.entries(cases))assert.equal(vietnameseInteger(value),words,value);
  assert.equal(vietnameseInteger('9007199254740993'),
    'chín triệu tỷ không trăm linh bảy nghìn tỷ một trăm chín mươi chín tỷ hai trăm năm mươi tư triệu bảy trăm bốn mươi nghìn chín trăm chín mươi ba');
});

test('money, percentages and decimals become spoken Vietnamese before symbols disappear',()=>{
  assert.equal(normalizeVietnameseNumbers('Giá 125.000₫, giảm 15%.'),
    'Giá một trăm hai mươi lăm nghìn đồng, giảm mười lăm phần trăm.');
  assert.equal(normalizeVietnameseNumbers('Giá 1 250 000 VND.'),'Giá một triệu hai trăm năm mươi nghìn đồng.');
  assert.equal(normalizeVietnameseNumbers('Giá 1,250,000đ.'),'Giá một triệu hai trăm năm mươi nghìn đồng.');
  assert.equal(normalizeVietnameseNumbers('3,14; 3.14; 0,05; -5,5°C.'),
    'ba phẩy một bốn; ba phẩy một bốn; không phẩy không năm; âm năm phẩy năm độ xê.');
  for(const value of ['1.234,56','1,234.56'])assert.equal(normalizeVietnameseNumbers(value),
    'một nghìn hai trăm ba mươi tư phẩy năm sáu');
});

test('dates, times, fractions, ranges and common units have distinct readings',()=>{
  assert.equal(normalizeVietnameseNumbers('Ngày 30/11/2026 lúc 18:45.'),
    'Ngày ba mươi tháng mười một năm hai nghìn không trăm hai mươi sáu lúc mười tám giờ bốn mươi lăm phút.');
  assert.equal(normalizeVietnameseNumbers('2026-11-30'),
    'ba mươi tháng mười một năm hai nghìn không trăm hai mươi sáu');
  assert.equal(normalizeVietnameseNumbers('05:00 và 05:07:03'),
    'năm giờ và năm giờ bảy phút ba giây');
  assert.equal(normalizeVietnameseNumbers('2/3, 5-10 kg, 4GB, 2km.'),
    'hai phần ba, năm đến mười ki lô gam, bốn gi ga bai, hai ki lô mét.');
  assert.equal(normalizeVietnameseNumbers('31/02/2026'),'31/02/2026','invalid dates are not invented');
});

test('phone numbers and OTP preserve zeroes and read digits individually',()=>{
  assert.equal(normalizeVietnameseNumbers('0901234567'),'không chín không một hai ba bốn năm sáu bảy');
  assert.equal(normalizeVietnameseNumbers('Số điện thoại 0901 234 567.'),
    'Số điện thoại không chín không một hai ba bốn năm sáu bảy.');
  assert.equal(normalizeVietnameseNumbers('Mã OTP: 012345.'),'Mã OTP: không một hai ba bốn năm.');
});

test('technical identifiers and addresses are preserved, and normalization is idempotent',()=>{
  const technical='GPT-5, v1.2.3, IP 192.168.25.106, https://example.com/123, test42@example.com';
  assert.equal(normalizeVietnameseNumbers(technical),technical);
  const text='Ngày 30/11/2026, 18:45, 125.000₫, 15%, 3,14, 0901234567.';
  const once=normalizeVietnameseNumbers(text);
  assert.equal(normalizeVietnameseNumbers(once),once);
});
