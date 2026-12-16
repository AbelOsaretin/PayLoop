# Getting started with PayLoop

This guide is for freelancers and clients who have never used Stellar or a crypto
wallet. It walks through the whole flow once: set up a wallet, get free test
money, create an invoice, share it, and pay it.

PayLoop currently runs on the Stellar **Testnet**. Everything below uses free
test money, so nothing you do here costs anything real.

Open the app at <https://pay-loop-neon.vercel.app>.

## Words you will see

- **Wallet**: a browser extension or website that holds your money and approves
  payments. Your wallet address is your PayLoop account; there is no separate
  sign-up.
- **Wallet address**: a long code that starts with `G` and is 56 characters
  long. It works like an account number. Sharing it is safe.
- **USDC**: a digital dollar. One USDC is meant to equal one US dollar.
- **Testnet**: a practice copy of the Stellar network where money is free.

## 1. Install a wallet

1. Install the [Freighter](https://www.freighter.app/) browser extension. (xBull,
   Albedo, Lobstr and Hana also work. Albedo runs in the browser with no
   extension.)
2. Open Freighter and choose **Create new wallet**. Write the recovery phrase
   down on paper and keep it private. Anyone with that phrase controls the
   wallet.
3. In Freighter, open **Settings → Network** and select **Test Net**.

## 2. Connect and get test funds

1. Open PayLoop and click **Connect wallet** in the top-right corner. Choose
   your wallet and approve the request.
2. Go to the **Dashboard**.

   ![Dashboard with balance, faucet and invoices](screenshots/dashboard.png)

3. Click **Enable USDC** and approve in your wallet. This one-time step lets
   your wallet hold USDC. Both freelancers and clients need it.
4. Click **Get test USDC**. The built-in faucet sends 500 test USDC to your
   wallet.

Every action also needs a tiny amount of test XLM to pay network fees. If your
wallet is brand new, get some from the Stellar Friendbot
(`https://friendbot.stellar.org/?addr=YOUR_ADDRESS`).

## 3. Create an invoice (freelancer)

1. Click **New invoice**.

   ![New invoice form](screenshots/create.png)

2. Pick a template, such as Website design or Logo design, or type your own
   description. The template list looks like this:

   ![Template picker](screenshots/template-picker.png)

3. Enter your client's wallet address and the amount in USDC. You can also set
   a due date.
4. Click **Preview invoice** to check what your client will see.
5. Click **Create invoice** and approve the request in your wallet.

## 4. Share the payment link

When the invoice is created, PayLoop shows a payment link like
`https://pay-loop-neon.vercel.app/pay/12`. Copy it and send it to your client
by email, chat or any other channel.

![Invoice created with a shareable link](screenshots/create-success.png)

## 5. Pay the invoice (client)

1. Open the payment link.
2. Click **Connect wallet**. Use the wallet whose address is on the invoice.
3. If you are asked to, click **Enable USDC** and approve it.
4. Click **Pay** and approve the request in your wallet.

The money reaches the freelancer within a few seconds, and the invoice changes
to **Paid**. Anyone can check the payment on the public explorer with the
**View on explorer** link.

![Paid invoice with explorer link](screenshots/pay.png)

## 6. Follow up

- **History** lists every invoice where you are the freelancer or the client.
- **Remind** on a pending invoice copies a ready-to-send reminder message.
- **Activity** shows every invoice on PayLoop.

  ![Activity feed](screenshots/activity.png)

## When something goes wrong

- **Payment fails with a trustline error**: the paying wallet has not clicked
  **Enable USDC** yet.
- **The wallet says "wrong network"**: switch the wallet to **Test Net**.
- **Wrong client address on an invoice**: invoices cannot be edited. Create a
  new one with the right address and send the new link.

More answers are on the in-app [Help page](https://pay-loop-neon.vercel.app/help).
