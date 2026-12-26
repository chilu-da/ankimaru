# ReRecite (リリサイト)

(特にプレゼンとかスピーチとか)一文ずつ暗記をしていくアプリ。最後まで行く頃には覚えているはず
Link: https://rerecite.chilu.dev/

旧URL（[ankimaru.chilu.dev](https://ankimaru.chilu.dev/) と [ankimaru.chilu.workers.dev](https://ankimaru.chilu.workers.dev/)）は既存の原稿保存領域を保持するために引き続き利用できます。ブラウザーの原稿はURLごとに保存されるので、新URLへ移る場合は旧URLの原稿をコピーして貼り付けてください。

1. 原稿を入力し、「覚え始める」を押します。句点・改行などで文を区切ります。
2. 画面の一文を覚え、「声で確かめる」を押します。初回はブラウザーが求めるマイクと音声認識の使用を許可します。
3. 原稿が隠れたら、先頭から今回の文まで順に読みます。通れば、覚える画面に次の一文だけが表示されます。最後の文まで暗唱すると完了です。

- ブラウザーが**確定した認識結果**と原稿を照合し、今の範囲に対する一致率を表示します。途中の仮認識だけで誤答にはしません。
- 読み間違い、または読み始めた後の3秒の無音で効果音を鳴らし、練習範囲の先頭に戻します。マイク・通信・認識サービスの異常は誤答ではありません。
- 句読点・空白・全半角・カタカナとひらがななどの表記差は無視します。すべての漢字の読み・同音異義語を識別できるわけではありません。難しい固有名詞はかなで入力すると表記差を減らせます。
- 音声認識はブラウザーの `SpeechRecognition` / `webkitSpeechRecognition` に依存します。非対応の場合や権限を拒否した場合は画面に理由を表示します。HTTPS または localhost が必要です。
- 原稿はこのブラウザーのローカルストレージに保存します（原稿を空にすると削除）。音声・認識結果をアプリのサーバーに保存する処理はありません。ブラウザーの音声認識サービスが音声を外部で処理する場合はあります。
- iPhone・iPadでマイクを許可しても音声認識が始まらない場合は、Safariで開き、端末のSiriまたは音声入力の設定を確認してください。マイクの許可と音声認識サービスの利用可否は別です。
- カメラ、アカウント、データベースは不要です。

## 開発

Node.js 24 で `npm ci`、`npm test`、`npm run build`。できた `dist/` を `npm run preview`（Python 3が必要）で確認できます。

本番は Cloudflare Workers Static Assets です。指定の Cloudflare アカウントでビルド後に `npx wrangler deploy`。認証情報はリポジトリに保存しません。

## 使用素材

- UI：React、shadcn/ui（Button）、Tailwind CSS、Phosphor Icons。
- 日本語書体：Noto Sans CJK JPのUI用サブセット。[OFL](public/FONT-LICENSE.txt)
- ミスの効果音：Kenney Interface Sounds「error_001.wav」。[CC0・出典](public/sounds/LICENSE.txt)
- shadcn/ui 部品の[ライセンス](src/components/ui/LICENSE.md)。

音声イベント・無音のタイミング・画面遷移はテスト用入力で再現しています。マイクの実音声に対する認識の正確さは端末、ブラウザー、周囲の音によって変わります。
