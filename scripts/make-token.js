// テスト用：指定したチケットIDに対するフィードバックトークンを手元で計算する。
// 本番ではトリガー1→軽量API→トリガー2の流れでZendesk側がこのトークンをチケットの
// カスタムフィールドに書き込むが、ローカルで動作確認するにはこのスクリプトで
// 同じ値を再現してcurlコマンドに使う。
//
// 使い方:
//   ZENDESK_FEEDBACK_SECRET=xxxx node scripts/make-token.js 12345

const crypto = require("crypto");

const ticketId = process.argv[2];
const secret = process.env.ZENDESK_FEEDBACK_SECRET;

if (!ticketId || !secret) {
  console.error("使い方: ZENDESK_FEEDBACK_SECRET=xxxx node scripts/make-token.js <ticketId>");
  process.exit(1);
}

const token = crypto.createHmac("sha256", secret).update(String(ticketId)).digest("hex");
console.log(token);
