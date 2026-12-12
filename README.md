# はじけ陣地

粒を溜めて弾けさせ、連鎖で相手の色を飲み込む陣取りゲーム（2〜6人・オンライン対戦）。
ブラウザだけで遊べます。サーバーも登録も不要です（P2P通信）。

遊び方とルールは [ルールブック.md](ルールブック.md) を見てください。

---

## GitHub Pages で公開する手順

1. GitHubで **Public** のリポジトリを作ります（「Add a README file」などのチェックは外す）。
2. 作ったリポジトリの画面で「uploading an existing file」を押し、ZIPを展開したフォルダの**中身**（`docs` フォルダや `README.md` など）をまとめてドラッグして、「Commit changes」を押します。
3. Settings → Pages を開き、Source を「Deploy from a branch」、Branch を `main`、フォルダを `/docs` にして Save。
4. 1〜5分後に `https://ユーザー名.github.io/リポジトリ名/` で公開されます。このアドレスを開いて部屋を作り、招待リンクを友達に送れば遊べます。

### 更新するとき

同じ名前のファイルを同じ場所に上書きアップロードするだけです（例：`docs/index.html`）。
リポジトリ名を変えなければ、アドレスとブラウザに保存された記録はそのままです。

---

## 開発者向け

```
npm install
npm test            # ロジックのテスト（node --test）
node build-web.js   # docs/index.html を作る（全部インラインの1ファイル）
npm run e2e         # Playwright の通しテスト（ローカル通信モード）
```

- `src/logic.js`：ゲームのルール（純粋関数）
- `src/host.js`：ホストの審判エンジン（正しい状態はホストだけが持つ。本人に見せてよい情報だけを送る）
- `src/net.js`：通信層（本番は Trystero／Nostr＋WebRTC、テストは BroadcastChannel）
- `src/app.js`：画面（textContent だけで表示）
- テスト用の切り替え：`index.html?net=local&who=a`（同じブラウザのタブ同士で通信。`who` ごとに保存領域を分ける）
- 同梱ライブラリ：Trystero 0.22.0（MIT）を esbuild で1ファイルにまとめています（CDNは使いません）。
