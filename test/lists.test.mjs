import test from "node:test";
import assert from "node:assert/strict";
import { parseList, collapse } from "../scripts/list-parser.mjs";
import { listVersion } from "../src/listmeta.js";

test("reads hosts files and plain adblock domain rules", () => {
  const { hosts } = parseList(
    [
      "0.0.0.0 ads.example",
      "127.0.0.1\ttracker.test",
      ":: v6.test",
      "::1 loop.test",
      "||metrics.example.net^",
      "plain.test",
      "  Mixed.CASE.test.  ",
      "under_score.test\r"
    ].join("\n")
  );
  assert.deepEqual([...hosts].sort(), ["ads.example", "loop.test", "metrics.example.net", "mixed.case.test", "plain.test", "tracker.test", "under_score.test", "v6.test"]);
});

test("skips comments, headers, exceptions, modifiers, rewrites, wildcards and single labels", () => {
  const { hosts, skipped } = parseList(
    [
      "! Title: Example",
      "# comment",
      "[Adblock Plus 2.0]",
      "",
      "@@||allowed.test^",
      "||third.test^$third-party",
      "||rewrite.test^$dnsrewrite=NOERROR;A;1.2.3.4",
      "||important.test^$important",
      "*.wild.test",
      "||*.wild.test^",
      "/regex\\.test/",
      "localhost",
      "0.0.0.0 localhost",
      "example.test/path",
      "-bad.test",
      "bad-.test"
    ].join("\n")
  );
  assert.deepEqual([...hosts], []);
  assert.equal(skipped, 12);
});

test("collapses subdomains of listed parents and keeps the output sorted", () => {
  const kept = collapse(new Set(["b.example.test", "a.b.example.test", "example.test", "zzz.test", "ad.test", "x.ad.test", "ads.test", "sub.parentless.test"]));
  assert.deepEqual(kept, ["ad.test", "ads.test", "example.test", "sub.parentless.test", "zzz.test"]);
  assert.deepEqual(kept, [...kept].sort());
});

test("reads the list version from the header, falling back to HTTP validators", () => {
  const none = new Headers();
  assert.equal(listVersion("! Title: X\n! Version: 2026.0927.0852.38\n", none), "2026.0927.0852.38");
  assert.equal(listVersion("# Last modified: 27 Sep 2026 08:52 UTC\n", none), "27 Sep 2026 08:52 UTC");
  assert.equal(listVersion("! Updated: 2026-09-27\n", none), "2026-09-27");
  assert.equal(listVersion("0.0.0.0 a.test\n", new Headers({ etag: '"abc"' })), '"abc"');
  assert.equal(listVersion("0.0.0.0 a.test\n", new Headers({ "last-modified": "Sun, 27 Sep 2026 08:52:00 GMT" })), "Sun, 27 Sep 2026 08:52:00 GMT");
  assert.equal(listVersion("0.0.0.0 a.test\n", none), null);
});
