# DA Boilerplate Forms

A form-first AEM Edge Delivery Services site created from the [aem-boilerplate](https://github.com/adobe/aem-boilerplate) template. The Forms additions are imported from [navneet-ag/garage-week-2026-winter](https://github.com/navneet-ag/garage-week-2026-winter) at `06fecc5`: the **Adaptive Forms block** renders forms on EDS pages, and the **Form Editor sidebar** edits embedded form JSON in DA.

## Environments

| Environment | URL |
|---|---|
| Preview | https://main--da-boilerplate--shraddhasingh683.aem.page/ |
| Live | https://main--da-boilerplate--shraddhasingh683.aem.live/ |

These URLs require Code Sync, a connected content source, and previewed or published content (see [Set up the site](#set-up-the-site)).

## What is in the repo

| Path | What it does |
|---|---|
| `blocks/form/` | Adaptive Forms block (vendored from [adobe-rnd/aem-boilerplate-forms](https://github.com/adobe-rnd/aem-boilerplate-forms)). Renders a form definition and submits it. |
| `blocks/hero`, `cards`, `columns`, `header`, `footer`, `fragment`, `widget` | Boilerplate blocks, unchanged. |
| `forms/contact-us.json` | Sample form definition (sheet format). Replace the `Action` value with your spreadsheet URL. |
| `scripts/aem.js` | Vendored EDS core. Do not edit. |
| `styles/`, `fonts/`, `icons/` | Base theme. |

A form is two pieces of content, not two more blocks:

1. **Form definition** – a sheet JSON that lists the fields. Authored in Google Sheets / Excel, or edited directly as JSON.
2. **A page with a `Form` block** – one table row whose second cell links to the published `.json` of the definition.

## Set up the site

Prerequisites: Node 18+, a GitHub account, an Adobe ID with access to [da.live](https://da.live), and an AEM Forms license.

1. **Install AEM Code Sync** on `shraddhasingh683/da-boilerplate` – https://github.com/apps/aem-code-sync/installations/new (choose *Only select repositories*, then this repo). Code Sync creates the `aem.page` / `aem.live` hosts for every branch.
2. **Choose DA as the content store** in the setup wizard that follows. The config should be `content.source: { "type": "markup", "url": "https://content.da.live/shraddhasingh683/da-boilerplate" }`. Check it with an IMS token:

   ```sh
   curl -s -H "Authorization: Bearer $DA_TOKEN" \
     https://admin.hlx.page/config/shraddhasingh683/sites/da-boilerplate.json
   ```

3. **Create the site in DA** – [da.live](https://da.live) → *Create site* → org `shraddhasingh683`, site `da-boilerplate`, pointing at this GitHub repo. Then create `nav`, `footer` and `index` documents.
4. **Preview** each document from the AEM Sidekick (or `POST https://admin.hlx.page/preview/shraddhasingh683/da-boilerplate/main/<path>`). The home page needs an `<h1>`.
5. Confirm the site is wired up:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' \
     https://admin.hlx.page/ping/shraddhasingh683/da-boilerplate
   ```

`fstab.yaml`, `helix-query.yaml` and `paths.json` are retired. Content source and other site settings live in the config service at `tools.aem.live`.

## Create the form

### As a spreadsheet (the normal path)

1. Create a Google Sheet or Excel workbook and rename the first tab to `shared-aem` (only `helix-default` and `shared-aem` are accepted).
2. One row per field, one column per property: `Name`, `Type`, `Label`, `Placeholder`, `Mandatory`, `Fieldset`, `Options`, `Value`, `Action`.
   Supported types include every HTML5 input type plus `textarea`, `select`, `fieldset`, checkbox/radio groups, panels and repeatable panels. See [form components](https://experienceleague.adobe.com/en/docs/experience-manager-cloud-service/content/edge-delivery/build-forms/forms-references/form-components).
3. Add the submit row: `Type` = `submit`, `Label` = button text, `Action` = the spreadsheet URL that should receive submissions (next section), `Value` = the thank-you message (a URL here redirects instead).
4. Share the workbook with `forms@adobe.com` as **Editor**.
5. Preview the sheet with the Sidekick and copy its `.json` URL, e.g. `https://main--da-boilerplate--shraddhasingh683.aem.page/contact-us.json`.
6. On the page in DA, insert a one-column, two-row table named `Form`, and put that `.json` URL in the second row as a **hyperlink** (plain text is ignored).

The same definition can be kept in the repo – `forms/contact-us.json` is a working example. Committed files are served from the site origin, so a page can link to `/forms/contact-us.json` instead of the Sidekick URL. That is the quickest way to iterate a form in this repo.

### Editing the definition as JSON

A definition is the sheet the pipeline would have produced:

```json
{
  ":type": "sheet",
  ":sheetname": "shared-aem",
  "total": 2,
  "offset": 0,
  "limit": 2,
  "columns": ["Name", "Type", "Label", "Mandatory"],
  "data": [
    { "Name": "email", "Type": "email", "Label": "Work email", "Mandatory": "true" },
    { "Name": "submit", "Type": "submit", "Label": "Submit", "Action": "<spreadsheet-url>" }
  ]
}
```

## Form Editor (DA sidebar extension)

`tools/form-editor/` is a sidebar extension for Experience Workspace / DA. With the cursor in a `form` block it shows the form's outline and edits the form JSON that is stored in the block's code block.

- Source: `sakshi-arora1/daform` at commit `a146389` (`tools/form-editor`). That repo is a work in progress, so treat this copy as a snapshot and re-sync from it.
- It loads the component models from `blocks/form/models/form-components/` on this site, including `_form.json`.
- After deploying the code, register it in the `library` sheet of the site config (`https://da.live/config#/shraddhasingh683/da-boilerplate`):

  | title | path |
  |---|---|
  | Form Editor | `https://main--da-boilerplate--shraddhasingh683.preview.da.live/tools/form-editor/form-editor.html` |

- Create a DA page containing a `form` block with an embedded Adaptive Form JSON code block. Reload the DA editor, open **Form Editor** from the sidebar, and put the cursor in that block. The source site's `/form-editor-demo` document is not included in this repository.

It edits forms stored as JSON inside the block (a `<pre><code>` holding the form definition). It does not edit the sheet-based definition in `forms/contact-us.json`, which is a separate model and the one the Forms Submission Service reads.

The React Submission wizard from `adobe-aem-forms/forms-spa` PR #749 is not included. It is hosted and registered separately, and its submission configuration bridge has not been validated with this site's runtime.

## Submit with the Forms Submission Service

The block submits document-based forms with an action type of `spreadsheet` or `aep` to `https://forms.adobe.com/adobe/forms/af/submit/{base64 form path}` – Adobe's hosted Forms Submission Service. The backend is Adobe-hosted; this repository does not deploy one.

1. **Add an `incoming` sheet** to the destination workbook (lowercase, exact). Column headers must match the field `Name` values, minus the submit row.
2. **Share the workbook with `forms@adobe.com` as Editor** (and allow link access where your platform requires it).
3. **Put the workbook URL in the `Action` column of the submit row** and publish the form.
4. **Check the destination** – the service verifies the referrer against the site host (`main--da-boilerplate--shraddhasingh683.aem.page` / `.aem.live`) and the repository against its allowlist. A 403 usually means the repo is not allowlisted yet, or `forms@adobe.com` has no edit access.

Test the endpoint directly (the form id is `base64("<form path>.json")`):

```sh
FORM_ID=$(printf '/forms/contact-us.json' | base64)
curl -i -X POST "https://forms.adobe.com/adobe/forms/af/submit/$FORM_ID" \
  --header 'Content-Type: application/json' \
  --header 'x-adobe-routing: tier=live,bucket=main--da-boilerplate--shraddhasingh683' \
  --data '{"data":{"name":"Jane Doe","email":"jane@example.com","company":"Example Inc.","message":"Hello"}}'
```

`201 Created` means the submission was accepted and queued, not that delivery succeeded. Confirm the submitted values in the destination workbook. Errors are retried and then dead-lettered by the service.

Where submissions go is a property of the form definition, so changing the destination is a content change, not a code change. Email and Adobe Experience Platform are also supported destinations.

### Reading the error

The service returns the reason in the `x-error` response header. Two reported during the source site's setup:

| `x-error` | Cause |
|---|---|
| `No submit definition sheets found for <url>` | The submit row's `Action` is empty or not a URL. It must be the spreadsheet link. |
| `Google API error - [404] Requested entity was not found` | The URL is a sheet the service cannot open: wrong ID, or `forms@adobe.com` has no edit access. |

A form submitted from the `.aem.page` preview reads the JSON from that same preview host, so the form definition has to be previewed before a submission can resolve it.

## Local development

```sh
npm i
npx -y @adobe/aem-cli up    # http://localhost:3000, serves previewed content
```

Add `?nx=main--da-boilerplate--shraddhasingh683` to a local URL to select this site's main preview. Local pages can be served from a `content/` folder.

## Linting

```sh
npm run lint      # eslint + stylelint
npm run lint:fix
```

Bundled form runtime files (`blocks/form/rules/`) are excluded in `.eslintignore`.

## Pull requests

Every PR needs a preview link for the branch, e.g.

```
https://{branch}--da-boilerplate--shraddhasingh683.aem.page/{path}
```

Merging to `main` ships code; content is published separately from DA.

## References

- [AEM Forms on Edge Delivery Services](https://www.aem.live/developer/forms)
- [Getting started with document-based forms](https://experienceleague.adobe.com/en/docs/experience-manager-cloud-service/content/edge-delivery/build-forms/getting-started-edge-delivery-services-forms/tutorial)
- [Forms Submission Service](https://experienceleague.adobe.com/en/docs/experience-manager-cloud-service/content/edge-delivery/build-forms/forms-submission-service)
- [AEM documentation](https://www.aem.live/docs/)
