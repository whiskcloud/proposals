import { html } from "hono/html";

export const landing = (business: string, sampleToken?: string) => html`<div class="wrap" style="max-width:560px;padding-top:12vh;padding-bottom:12vh">
  <div class="accept-card" style="margin:0"><div class="art"></div>
    <h2>${business}</h2>
    <p style="margin:0 0 22px;opacity:.85">Proposals and quotes</p>
    <form method="post" action="/demo/start" class="inline"><button class="btn primary big" type="submit">Look around</button></form>
    ${sampleToken ? html`<p style="margin:16px 0 0"><a href="/p/${sampleToken}" style="color:inherit">A client's view</a></p>` : ""}
  </div>
</div>`;
