# zendesk-feedback-api

Zendesk AIエージェントの一次回答メールに載せる「解決しました／解決しませんでした」ボタンを受け取る軽量API。

設計の元ネタ：
- `Projects/zendesk-ai-first-response-proposal.md`（全体の提案）
- `Projects/zendesk-ai-first-response-resolved-button-design.md`（この部分の技術設計）

PO Dashboardとは別のVercelプロジェクトとして動かす（同じVercelアカウントは使うが、コードベースは分離する）。

## できること

- `GET /api/zendesk-feedback?ticket=&token=&action=solved` → トークン検証後、チケットをSolvedに変更
- `GET /api/zendesk-feedback?ticket=&token=&action=not_solved` → コメント入力フォームを表示
- `POST /api/zendesk-feedback`（フォーム送信）→ トークン再検証後、公開コメント追加＋`ai-unresolved`タグ付与＋ステータスをOpenに戻す

トークンは `HMAC-SHA256(ticket_id, 秘密鍵)` で、Zendesk側のトリガー1→このAPI→トリガー2の流れで発行・チケットのカスタムフィールドに書き込まれる想定（詳細は設計ドキュメント参照）。**この部分（トリガー構成・カスタムフィールド作成）はまだこのリポジトリの範囲外で、Zendesk側の設定作業として別途進める。**

## 環境変数（Vercelのプロジェクト設定に登録する。コードや.envファイルをコミットしない）

`.env.example` を参照。

| 変数名 | 内容 |
|---|---|
| `ZENDESK_SUBDOMAIN` | 例: `daysio` |
| `ZENDESK_API_EMAIL` | APIトークン認証用の管理者メールアドレス |
| `ZENDESK_API_TOKEN` | ZendeskのAPIトークン |
| `ZENDESK_FEEDBACK_SECRET` | HMAC署名用の秘密鍵（長いランダム文字列。Zendesk側のトリガー1が呼ぶWebhook側でも同じ値を使う） |

## ローカルでの動作確認

```bash
npm install -g vercel   # 初回のみ
vercel dev
```

別ターミナルでテスト用トークンを作る：

```bash
ZENDESK_FEEDBACK_SECRET=xxxx node scripts/make-token.js 12345
```

出てきたトークンを使って動作確認：

```bash
# 解決済みにする
curl "http://localhost:3000/api/zendesk-feedback?ticket=12345&token=<token>&action=solved"

# 未解決フォームを表示
curl "http://localhost:3000/api/zendesk-feedback?ticket=12345&token=<token>&action=not_solved"
```

**必ずZendesk上のテスト用チケット（本物のお客様チケットではないもの）のIDで試すこと。**

## デプロイ

**本番URL：`https://zendesk-feedback-api.vercel.app`**（Vercelプロジェクト `tm-sakuma-3974s-projects/zendesk-feedback-api`）

GitHubへのpushでは自動デプロイされない（後述の既知の問題）。コードを直したら、**毎回手動でCLIからデプロイする**：

```bash
cd zendesk-feedback-api
vercel --prod --yes
```

初回のみ `vercel login`（ブラウザでデバイス認証）→ `vercel link --project zendesk-feedback-api` が必要。

GitHubリポジトリ（`github.com/tomomi390/zendesk-feedback-api`）へのpushはコードの履歴管理のためだけに行う。

### 既知の問題：GitHub自動デプロイが機能しない
VercelのGit連携で表示される接続先が、実際にpushしている `tomomi390/zendesk-feedback-api` ではなく、別の参照（`tm-sakuma/zendesk-feedback-api`、実在しないURLで404）になっていた。原因はVercel初回インポート時の「Enter a git repository URLを貼り付け」方式によるもので、GitHub Appの連携スコープに`tomomi390`アカウントが含まれていなかった（Only select repositoriesではなくAll repositoriesだったにもかかわらず、Vercel側のログイン識別子が別アカウント`tm-sakuma-3974`だったため紐付かなかった）。
直すには本来GitHub連携をやり直す必要があるが、**CLIデプロイで代替する方が早いと判断し、そちらを正式な運用にした**。

## 既知の制約（MVP）

- 二重送信防止（排他制御）は未実装。同じリンクを連打された場合の挙動は未検証
- エラー時のリトライは未実装（Zendesk API呼び出しが失敗したら、ユーザーにエラーページが出るのみ）
- まずはテスト用タグで絞ったトリガーで検証してから、本番の全件対応に展開する（詳細は `Projects/zendesk-ai-first-response-proposal.md`）
