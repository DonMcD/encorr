# Signing in with Authentik

You need to be an admin in both Authentik and Encorr.

## 1. In Encorr
Open **Server → Sign-in** at the address people use, and copy the **Redirect address** under Single sign-on. Leave the page open.

The redirect address matches the address you have open. If people also open Encorr at another address, such as `http://192.168.1.10:5056` at home, add that one with `/signed-in` on the end in Authentik too. Otherwise Authentik turns them away there. Email and password work at every address.

## 2. In Authentik
1. In the Admin interface, open **Applications → Applications** and press **New Application**.
2. Name it Encorr, with the slug `encorr`.
3. Choose **OAuth2/OIDC** as the provider type.
4. Keep the client confidential, so that it has a client secret.
5. Paste Encorr's redirect address under **Redirect URIs**, as an exact match.
6. Choose a **Signing Key**. Without one, Encorr cannot check who is signing in.
7. Create the application, then copy the client ID and client secret.

By default, everyone in Authentik can open a new application. To limit that, bind a group to it.

## 3. Back in Encorr
Fill in the name for the button, the client ID and the client secret. The issuer address looks like `https://auth.example.com/application/o/encorr/`.

**Let new people in** gives everyone Authentik lets through an Encorr account. Turn it off if people should need an invite.

## 4. Connect your own account
If you already have an Encorr account, sign in with your password, open **Account → Connected accounts** and press **Connect**. Encorr never links accounts because the email matches, since that would let someone else in.

Your password keeps working, so you can still get in when Authentik is down.
