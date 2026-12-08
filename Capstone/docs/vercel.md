# Deploy EsportEcho on Vercel and Render

Vercel serves the dashboard. One gateway process on Render owns the shared match, serves WebSocket updates and runs FFmpeg. Every visitor can control the same match. Restarting the gateway clears the session.

1. Import this repository into Vercel and set the project root to `Capstone/client`. Use the Vite preset and set the production branch to `deploy/esportecho-vercel`. The checked-in `vercel.json` sets the install command, build command and output directory. Identify the project's stable production domain under Settings → Domains.
2. In Render, create a Blueprint from the same repository and branch using the root `render.yaml`. For `ESPORTECHO_DASHBOARD_ORIGIN`, enter the exact Vercel production origin including `https://`, with no path or trailing slash. The Blueprint selects the Free instance type, which can sleep between visits. Choose an always-on instance for deployments requiring continuous availability.
3. Once the gateway is healthy, copy its actual HTTPS origin into the Vercel **Production** environment variable `VITE_GATEWAY_ORIGIN`. Deploy or redeploy the frontend. The hosted build requires this value. For previews, use a separate gateway and a stable preview domain so preview controls cannot affect the production match.
4. Open the Vercel production URL. The dashboard connects to the gateway automatically and shows the current shared match.

## Check the release

Open the gateway's `/health` endpoint and confirm it returns `healthy`. In a fresh browser tab, wait for the gateway to connect and step one round. Open a second tab and check that the same round appears automatically. Under Broadcast, start the synthetic HUD, wait for an analysis update and stop it. A YouTube HUD run additionally depends on YouTube serving media to the deployed gateway's network.

If the dashboard stays disconnected, check the gateway status in Render and compare the browser address with `ESPORTECHO_DASHBOARD_ORIGIN`. The value must match the domain actually used, including any custom domain. Changing `VITE_GATEWAY_ORIGIN` requires a new Vercel build.

To roll back, restore a known working Vercel deployment and its compatible gateway revision in Render. Restarting the gateway ends active analysis. Keep one gateway instance and one Uvicorn worker for this version.

Both Vercel and Render deploy automatically from the `deploy/esportecho-vercel` branch once Vercel is configured with Root Directory `Capstone/client`, the Vite preset, and Production Branch `deploy/esportecho-vercel`. Keep `main` free from overwriting Vercel production by ensuring `Production Branch` is set to `deploy/esportecho-vercel` in Vercel project settings. If deploying manually via Vercel CLI with `Root Directory` set to `Capstone/client`, build and deploy with `npx vercel build --prod` and `npx vercel deploy --prebuilt --prod` (or deploy from the repository root) rather than uploading `Capstone/client` directly.

If YouTube rate-limits HUD extraction, the gateway waits 15 minutes before allowing another YouTube analysis attempt. The start endpoint returns HTTP 503 and a `Retry-After` header during this interval. **Watch only** opens the embedded broadcast. Reference videos can still be attached to the replay, and the synthetic HUD remains available.

Provider references: [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite), [Render Blueprint fields](https://render.com/docs/blueprint-spec), [Render Free services](https://render.com/docs/free).
