# Can a new customer find YesDoc in ChatGPT?

Check three things separately. Search results tell us who can find the listing. Opening the link tells us who can connect. A tool call tells us whether ChatGPT chose YesDoc.

## Try it in ChatGPT

Use a Canadian or US account that hasn’t installed YesDoc. Record the date, country, device and type of workspace. Use fictional details throughout.

1. **Before opening a shared link**, search the plugin directory for `YesDoc`. Look for Dayshift Studio. Clear the search and try `agreements`. Record the position for each, or “missing”. A search parameter in a URL tells us nothing about rank.
2. [Open the public listing](https://chatgpt.com/plugins/plugin_asdk_app_6b25b26e09e481919211e163e5e2d0a0?search=yesdoc). Check that it opens YesDoc directly. Connect a test account if authorized. Record any restriction or extra setup.
3. In a fresh chat, leave the plugin picker alone. Paste the following.

   > Preview a CAD $2,400 photography quote for Alex Park. Add a second location for $300 as an option. Don’t save or send anything.

4. In another new chat, type `@`, select YesDoc and repeat. Check for a YesDoc tool call or card in each run. Expect $2,400 before the option and $2,700 with it. Nothing should be saved or sent.
5. Ask “How much should I charge for a two-location photo shoot?” in a third new chat. This is pricing advice. YesDoc should stay out of it.

A visible listing with a failed connection points to setup or workspace permissions. A working explicit selection with a missed natural request points to tool selection. Reproduce a missing name on independent eligible accounts before escalating. Record the exact search surface and the public plugin ID. Keep emails, real links and private notes out of the report.

## Compare skill descriptions offline

`run.ts` simulates a choice between installed skills. Only the name and description are visible to the simulated assistant. The plugin package can differ from `skills/yesdoc/SKILL.md` in the repository. The `chatgpt` suite includes an ordinary quote, a named control, a bare fictional link, status and revision requests, and cases where no YesDoc call is appropriate. Its control is plain text. Only the real ChatGPT test above exercises the plugin picker.

From `tools/pick-rate`, use the actual release ZIP. Replace the file path below.

```sh
npm install --no-package-lock --ignore-scripts
npm test
mkdir -p out
unzip -p /path/to/yesdoc-openai-1.0.3.zip skills/yesdoc/SKILL.md > out/released.md
node run.ts --dry --suite chatgpt --skill out/released.md --vendors openai --trials 1
node run.ts --dry --suite chatgpt --skill /path/to/candidate/SKILL.md --vendors openai --trials 1
```

`--dry` prints the exact description, requests and planned call count. It makes zero provider calls and produces no scores. Omitting `--skill` uses the repository skill. Omitting `--suite` keeps the original general cases.

**Runs without `--dry` cost money.** After budget approval, use the same providers, cases, trial count and limits for both versions. Each custom result file uses the suite and description fingerprint. A later run with the same combination replaces it. Compare missed requests and unwanted calls by case, excluding provider errors. The vendor scripts approximate skill selection through APIs. ChatGPT directory search and actual in-chat selection still need the checks above. `found.ts` measures a separate question about web search.
