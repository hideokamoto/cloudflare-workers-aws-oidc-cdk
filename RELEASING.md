# リリース手順

このリポジトリはnpm trusted publishingで公開します。長期有効な`NPM_TOKEN`は使いません。

## 初回公開

npm trusted publisherはpackageがnpmへ存在するまで設定できません。初回だけnpmアカウントで手動公開します。

1. リポジトリをpublicなGitHubリポジトリへpushします。
2. npmへログインします。

```bash
npm login
```

3. 依存関係を入れて公開します。2FAを有効にしている場合はOTPの入力が必要です。

```bash
corepack pnpm install --frozen-lockfile
npm publish --access public
```

4. trusted publisherを設定します。

```bash
npm install --global npm@^11.15.0
npm trust github cloudflare-workers-aws-oidc-cdk --file publish.yml --repo hideokamoto/cloudflare-workers-aws-oidc-cdk --allow-publish --yes
```

5. npmのpackage settingsでPublishing accessを開き、`Require two-factor authentication and disallow tokens`を選びます。

trusted publisher設定は、最初のOIDC publish成功まで2日でexpiredになります。次回releaseをすぐ行わない場合は、trusted publisherの設定を次回release前まで延期してください。

## 2回目以降

`main`でversionを上げてtagをpushします。tag名は`package.json`のversionへ`v`を付けた文字列と一致させてください。

```bash
npm version patch
git push origin main --follow-tags
```

`publish.yml`がlint、typecheck、testを実行し、成功時だけ`npm publish --provenance`を実行します。tagと`package.json`が一致しない場合はpublishしません。
