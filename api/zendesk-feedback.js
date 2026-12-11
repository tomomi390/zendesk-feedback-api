// Zendesk AI一次回答メールの「解決しました／解決しませんでした」ボタンを受け取るエンドポイント。
// 設計: Projects/zendesk-ai-first-response-resolved-button-design.md
//
// GET  /api/zendesk-feedback?ticket=123&token=xxx&action=solved
//   → トークン検証後、チケットをSolvedに変更して完了ページを表示
// GET  /api/zendesk-feedback?ticket=123&token=xxx&action=not_solved
//   → トークン検証後、コメント入力フォームを表示（送信先は同じURL・POST）
// POST /api/zendesk-feedback  (body: ticket, token, comment)
//   → トークン再検証後、公開コメントを追加し、ai-unresolvedタグを付けてOpenに戻す
//
// 必要な環境変数（Vercelのプロジェクト設定で登録する。コードには書かない）:
//   ZENDESK_SUBDOMAIN        例: daysio
//   ZENDESK_API_EMAIL        APIトークン認証に使う管理者メールアドレス
//   ZENDESK_API_TOKEN        ZendeskのAPIトークン（パスワードではない）
//   ZENDESK_FEEDBACK_SECRET  HMAC署名に使う秘密鍵（長いランダム文字列）

const crypto = require("crypto");

// このZendeskインスタンスでは「期日」フィールドがチケット全体で
// Solvedにする際に必須設定になっている（scripts/zendesk_check_solve_required_field.py
// で確認済み）。AIによる自動解決時は、解決日（＝実行時点の今日の日付）を入れる。
const DUE_DATE_FIELD_ID = 5585814121118;

function todayDateString() {
  // YYYY-MM-DD形式（期日フィールドのバリデーション regexp と一致させる）
  return new Date().toISOString().slice(0, 10);
}

function verifyToken(ticketId, token) {
  const secret = process.env.ZENDESK_FEEDBACK_SECRET;
  if (!secret) {
    throw new Error("ZENDESK_FEEDBACK_SECRET が設定されていません");
  }
  const expected = crypto
    .createHmac("sha256", secret)
    .update(String(ticketId))
    .digest("hex");
  // タイミング攻撃を避けるため timingSafeEqual で比較する
  const expectedBuf = Buffer.from(expected, "utf8");
  const tokenBuf = Buffer.from(String(token || ""), "utf8");
  if (expectedBuf.length !== tokenBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, tokenBuf);
}

function zendeskAuthHeader() {
  const email = process.env.ZENDESK_API_EMAIL;
  const apiToken = process.env.ZENDESK_API_TOKEN;
  if (!email || !apiToken) {
    throw new Error("ZENDESK_API_EMAIL / ZENDESK_API_TOKEN が設定されていません");
  }
  const basic = Buffer.from(`${email}/token:${apiToken}`).toString("base64");
  return `Basic ${basic}`;
}

function zendeskBaseUrl() {
  const subdomain = process.env.ZENDESK_SUBDOMAIN;
  if (!subdomain) {
    throw new Error("ZENDESK_SUBDOMAIN が設定されていません");
  }
  return `https://${subdomain}.zendesk.com/api/v2`;
}

async function getTicket(ticketId) {
  const res = await fetch(`${zendeskBaseUrl()}/tickets/${ticketId}.json`, {
    headers: {
      Authorization: zendeskAuthHeader(),
      "Content-Type": "application/json",
    },
  });
  if (!res.ok) {
    throw new Error(`チケット取得に失敗しました（HTTP ${res.status}）`);
  }
  const data = await res.json();
  return data.ticket;
}

async function markSolved(ticketId) {
  const res = await fetch(`${zendeskBaseUrl()}/tickets/${ticketId}.json`, {
    method: "PUT",
    headers: {
      Authorization: zendeskAuthHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ticket: {
        status: "solved",
        custom_fields: [
          { id: DUE_DATE_FIELD_ID, value: todayDateString() },
        ],
      },
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Solved更新に失敗しました（HTTP ${res.status}）: ${text}`);
  }
}

async function addUnresolvedComment(ticketId, commentBody, requesterId, existingTags) {
  // Zendeskのチケット更新には「既存タグを保持したまま追加する」フィールドが無いため、
  // 取得済みの現在のタグに ai-unresolved をマージしてから tags で上書きする。
  const mergedTags = Array.from(new Set([...(existingTags || []), "ai-unresolved"]));

  const res = await fetch(`${zendeskBaseUrl()}/tickets/${ticketId}.json`, {
    method: "PUT",
    headers: {
      Authorization: zendeskAuthHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ticket: {
        status: "open",
        tags: mergedTags,
        comment: {
          body: commentBody,
          public: true,
          author_id: requesterId,
        },
      },
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`コメント追加に失敗しました（HTTP ${res.status}）: ${text}`);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function htmlPage(title, bodyHtml) {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: -apple-system, "Hiragino Sans", "Yu Gothic", sans-serif; max-width: 480px; margin: 48px auto; padding: 0 20px; color: #222; }
  h1 { font-size: 1.2rem; }
  textarea { width: 100%; min-height: 120px; font-size: 1rem; padding: 8px; box-sizing: border-box; }
  button { margin-top: 12px; padding: 10px 20px; font-size: 1rem; cursor: pointer; }
  .error { color: #b00020; }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

module.exports = async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const { ticket, token, action } = req.query;

      if (!ticket || !token || !action) {
        res.status(400).send(htmlPage("エラー", "<h1>パラメータが不足しています</h1>"));
        return;
      }
      if (!verifyToken(ticket, token)) {
        res.status(403).send(htmlPage("エラー", "<h1>リンクが無効です</h1><p>お手数ですが、メールのリンクからやり直してください。</p>"));
        return;
      }

      if (action === "solved") {
        await markSolved(ticket);
        res.status(200).send(
          htmlPage(
            "ありがとうございました",
            "<h1>ありがとうございました</h1><p>解決済みとして記録しました。</p>"
          )
        );
        return;
      }

      if (action === "not_solved") {
        res.status(200).send(
          htmlPage(
            "もう少し詳しく教えてください",
            `<h1>もう少し詳しく教えてください</h1>
            <p>解決しなかった内容について、状況を教えてください。送信すると担当者が確認します。</p>
            <form method="POST" action="/api/zendesk-feedback">
              <input type="hidden" name="ticket" value="${escapeHtml(ticket)}">
              <input type="hidden" name="token" value="${escapeHtml(token)}">
              <textarea name="comment" required placeholder="例：手順通りに操作しましたが、〇〇の画面でエラーが出ました"></textarea>
              <br>
              <button type="submit">送信する</button>
            </form>`
          )
        );
        return;
      }

      res.status(400).send(htmlPage("エラー", "<h1>不正なリクエストです</h1>"));
      return;
    }

    if (req.method === "POST") {
      const { ticket, token, comment } = req.body || {};

      if (!ticket || !token || !comment) {
        res.status(400).send(htmlPage("エラー", "<h1>パラメータが不足しています</h1>"));
        return;
      }
      if (!verifyToken(ticket, token)) {
        res.status(403).send(htmlPage("エラー", "<h1>リンクが無効です</h1>"));
        return;
      }

      const ticketData = await getTicket(ticket);
      await addUnresolvedComment(ticket, comment, ticketData.requester_id, ticketData.tags);

      res.status(200).send(
        htmlPage(
          "送信しました",
          "<h1>送信しました</h1><p>担当者が確認の上、改めてご連絡します。</p>"
        )
      );
      return;
    }

    res.status(405).send(htmlPage("エラー", "<h1>許可されていないメソッドです</h1>"));
  } catch (err) {
    console.error(err);
    res.status(500).send(
      htmlPage("エラー", `<h1 class="error">処理中にエラーが発生しました</h1><p>${escapeHtml(err.message)}</p>`)
    );
  }
};
