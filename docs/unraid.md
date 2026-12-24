# Encorr on Unraid

## Install

Do this once, in Unraid's own terminal (the **>_** button at the top right).

1. Sign in to Docker Hub, because the image is private. Use an access token with **Read-only** access as the password:

   ```sh
   docker login -u smokingquack
   ```

2. Add the Encorr template and its icon:

   ```sh
   docker pull smokingquack/encorr:latest
   mkdir -p /boot/config/plugins/dockerMan/templates-user /var/lib/docker/unraid/images
   docker run --rm smokingquack/encorr:latest cat unraid/encorr.xml > /boot/config/plugins/dockerMan/templates-user/my-Encorr.xml
   docker run --rm smokingquack/encorr:latest cat apps/web/dist/icon-512.png > /var/lib/docker/unraid/images/Encorr-icon.png
   ```

3. Open the **Docker** tab, press **Add Container**, and choose **Encorr** under **Template**. Check the port and the app data folder, then press **Apply**.
4. Click the Encorr icon, choose **Logs**, and copy the setup code.
5. Click the icon again, choose **WebUI**, and create the admin account.

## Connect Lidarr

In Encorr, open Settings → Lidarr. Use your server's own address, such as `http://192.168.1.10:8686`. `localhost` does not work, because inside the container it means Encorr itself. The API key is in Lidarr under Settings → General.

If Encorr and Lidarr are on the same custom Docker network, `http://lidarr:8686` works too, using the name of your Lidarr container.

## Use it from outside your home

Never forward Encorr's port on your router. Put it behind a reverse proxy with HTTPS, such as SWAG or Nginx Proxy Manager:

1. Create a Docker network, once, with `docker network create proxynet`. Set **Network Type** to `proxynet` for both the proxy and Encorr.
2. In the proxy, send your domain to `http://Encorr:5056`. For Nginx Proxy Manager, also turn on **Force SSL**.
3. Find the network's address with `docker network inspect proxynet | grep Subnet`.
4. Edit Encorr. Set **Public address** to your full `https://` address, and **Trusted proxy** to that subnet.
5. Remove the **Web port** from Encorr, so that people can only reach it through the proxy. If you keep it, someone at home could pretend to be at another address.

[Opening Encorr to the internet](internet.md) lists what to check afterwards.

## Update

The Docker tab shows when an update is ready. Unraid forgets the Docker Hub sign-in when the server restarts, so run `docker login -u smokingquack` again if an update cannot be downloaded or shows as not available.

## Back up

Stop Encorr and copy the whole `/mnt/user/appdata/encorr` folder. The Appdata Backup plugin does this for you. Keep the copies private, because they include the key that unlocks your Lidarr API key.

## If it does not start

- **The log says Encorr cannot write to /config:** run `chown -R 99:100 /mnt/user/appdata/encorr` in the Unraid terminal, and start it again. This also applies after copying in a backup from another computer.
- **The port is in use:** change **Web port** to another number, such as 5057.
