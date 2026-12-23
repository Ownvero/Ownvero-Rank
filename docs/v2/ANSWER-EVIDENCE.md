# Investigate AI answers

1. In **AI visibility**, choose a period and evidence source. Use **Prompt portfolio** to find a saved question or an observed prompt. Saving a prompt does not schedule checks.
2. For a key-free investigation, choose **Import answer**, enter the exact question, select the surface and paste the response with its full URLs. Ownvero Rank saves the text in the project as imported evidence. Only paste material the team may retain. A live probe uses provider credentials, can incur fees and may differ from the consumer experience.
3. Under **Answer monitor**, choose **Review gaps** to inspect responses that cite a competitor without citing your brand. **Competitors** and **Citation sources** also link back to response records. Open the saved text and follow its links to verify attribution.
4. Use **Compare answers** to see common and exclusive URLs. Reload the comparison URL to reopen both records in the same project. Share it only with authorised teammates. Filters can include prompt text.

## How to read the numbers

The period, origin, prompt and surface determine the headline sample. Inspecting a gap or source narrows the table while preserving that baseline. Demo responses are fictional. Organic rank records are excluded. Search captures with no AI block count in the sample.

- Citation, mention and recommendation rates count matching observations divided by all observations. Repeated captures count separately. The 95% Wilson interval for citation rate assumes independent trials. Correlation and selective collection can make the interval misleading.
- Link share counts each exact URL once per response and divides by all such citations, including untracked publishers. Reach counts distinct responses citing a source divided by all responses, including unlinked ones. Multiple sources can reach the same response. A dash indicates an undefined rate.
- Host grouping ignores case, a leading `www.` and a trailing dot. Owned links take precedence. Other links use the most specific configured competitor domain or subdomain match, then any historical competitor attribution.
- Comparisons hold prompt text, origin, market, stored language and period fixed. Missing language can match another missing value. The nearest same-surface capture is preferred. Other surfaces remain eligible even under a surface filter. Differences describe the saved samples and cannot establish causation.

## Verify locally

Use a disposable local demo with `OWNVERO_RANK_SEED_DEMO=true`, the QA account from [the browser bootstrap](../../scripts/e2e_browser_check.py) and no provider keys. Install Python Playwright with Chromium or set `CHROME_PATH` to a local Chrome executable. From the repository root, run the following checks.

```sh
pnpm exec vitest run apps/web/src/visibility.test.ts
OWNVERO_RANK_WEB_URL=http://127.0.0.1:4197 python3 scripts/visibility-check.py
```

The [browser check](../../scripts/visibility-check.py) exercises keyboard navigation, URL comparisons and reload, rival and host drilldowns, and a narrow dark layout with missing credentials. It blocks the probe endpoint and validates paste controls without submitting. Screenshots go to `test-results/visibility` or `OWNVERO_RANK_SCREENSHOT_DIR`.
