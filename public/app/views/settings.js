import { el, icon, iconButton, snackbar, setFab, pageHead, confirmDialog, chooseDialog, promptDialog, guarded, switchInput, breakable, emptyState } from "../dom.js";
import { goBack, navigate } from "../router.js";
import { relativeTime } from "../format.js";
import { themeMode, themeModes, setTheme } from "../theme.js";
import { currentState, saveSettings, addDevice, renameDevice, removeDevice } from "../api.js";

const installsProfiles = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
const isWindows = /Windows/.test(navigator.userAgent);
const isAndroid = /Android/.test(navigator.userAgent);
const ANDROID_PACKAGE = "com.vasilispngs.adblock";
const ANDROID_APK_URL = "https://github.com/VasilisPngs/Adblock/releases/download/Adblock/Adblock.apk";
const EDGE_V4 = ["104.21.67.43", "172.67.211.250"];
const EDGE_V6 = ["2606:4700:3037::6815:432b", "2606:4700:3037::ac43:d3fa"];
const barLead = document.getElementById("bar-lead");

function androidIntentUrl(endpoint) {
  return `intent://dns?url=${encodeURIComponent(endpoint)}#Intent;scheme=adblock;action=android.intent.action.VIEW;package=${ANDROID_PACKAGE};S.browser_fallback_url=${encodeURIComponent(ANDROID_APK_URL)};end`;
}

function chromeDnsConfig(endpoint) {
  return JSON.stringify({
    servers: [{ template: endpoint, endpoints: [{ ips: [...EDGE_V4, ...EDGE_V6] }] }]
  });
}

function windowsScript(host, endpoint) {
  return [
    "@echo off",
    "setlocal",
    'set "SELF=%~f0"',
    "net session >nul 2>&1",
    "if %errorlevel% neq 0 (",
    '  powershell -NoProfile -Command "Start-Process -FilePath $env:SELF -Verb RunAs"',
    "  exit /b",
    ")",
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "$c = Get-Content -LiteralPath $env:SELF -Raw; $m = \'===P\' + \'S===\'; Invoke-Expression $c.Substring($c.IndexOf($m) + $m.Length)"',
    "pause",
    "exit /b",
    "===PS===",
    "$ErrorActionPreference = 'Stop'",
    `$hostName = '${host}'`,
    `$url = '${endpoint}'`,
    `$v4 = @(${EDGE_V4.map((ip) => `'${ip}'`).join(", ")})`,
    `$v6 = @(${EDGE_V6.map((ip) => `'${ip}'`).join(", ")})`,
    "Write-Host '=== AdblockDNS Windows 11 Setup ==='",
    "Write-Host '[1] Enable AdblockDNS (DoH IPv4 + IPv6)'",
    "Write-Host '[2] Reset DNS to Automatic (DHCP)'",
    "$choice = Read-Host 'Select 1 or 2'",
    "if ($choice -eq '2') {",
    '  $existing = @(Get-DnsClientDohServerAddress -ErrorAction SilentlyContinue | Where-Object { $_.DohTemplate -like "*$hostName*" } | ForEach-Object { $_.ServerAddress })',
    "  $allIps = @($v4 + $v6 + $existing | Sort-Object -Unique)",
    "  $adapters = Get-NetAdapter -Physical | Where-Object { $_.InterfaceGuid }",
    "  foreach ($a in $adapters) {",
    "    Set-DnsClientServerAddress -InterfaceIndex $a.ifIndex -ResetServerAddresses -ErrorAction SilentlyContinue",
    "    $guid = $a.InterfaceGuid.ToLower()",
    '    $base = "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Dnscache\\InterfaceSpecificParameters\\$guid\\DohInterfaceSettings"',
    "    foreach ($ip in $allIps) {",
    '      Remove-Item -Path "$base\\Doh\\$ip" -Recurse -Force -ErrorAction SilentlyContinue',
    '      Remove-Item -Path "$base\\Doh6\\$ip" -Recurse -Force -ErrorAction SilentlyContinue',
    "    }",
    '    Write-Host "Reset adapter: $($a.Name)"',
    "  }",
    "  foreach ($ip in $allIps) { netsh dnsclient delete encryption server=$ip > $null 2>&1 }",
    "  ipconfig /flushdns > $null",
    "  Write-Host ''",
    "  Write-Host 'Done! DNS restored to Automatic (DHCP).'",
    "  return",
    "}",
    "if ($choice -ne '1') { Write-Host 'Cancelled.'; return }",
    "Write-Host 'Testing device URL...'",
    "try {",
    '  $probe = Invoke-WebRequest -UseBasicParsing -Uri "$($url)?dns=AAABAAABAAAAAAAAB2V4YW1wbGUDY29tAAABAAE" -TimeoutSec 10',
    '  if ($probe.StatusCode -ne 200) { throw "HTTP $($probe.StatusCode)" }',
    "} catch {",
    '  Write-Host "Device URL rejected or unreachable: $($_.Exception.Message)"',
    "  Write-Host 'No Windows DNS settings were changed.'",
    "  return",
    "}",
    "try {",
    "  $live = [System.Net.Dns]::GetHostAddresses($hostName)",
    "  $live4 = @($live | Where-Object { $_.AddressFamily -eq 'InterNetwork' } | ForEach-Object { $_.IPAddressToString } | Sort-Object -Unique)",
    "  $live6 = @($live | Where-Object { $_.AddressFamily -eq 'InterNetworkV6' } | ForEach-Object { $_.IPAddressToString } | Sort-Object -Unique)",
    "  if ($live4.Count -ge 1) { $v4 = $live4 }",
    "  if ($live6.Count -ge 1) { $v6 = $live6 }",
    "} catch {}",
    "$adapters = @(Get-NetAdapter -Physical | Where-Object { $_.InterfaceGuid -and $_.Status -ne 'Disabled' })",
    "if ($adapters.Count -eq 0) { Write-Host 'No physical Ethernet or Wi-Fi adapter found.'; return }",
    "foreach ($ip in ($v4 + $v6)) {",
    "  netsh dnsclient delete encryption server=$ip > $null 2>&1",
    "  netsh dnsclient add encryption server=$ip dohtemplate=$url autoupgrade=yes udpfallback=no | Out-Null",
    "}",
    "foreach ($a in $adapters) {",
    "  $hasV4 = [bool](Get-NetAdapterBinding -Name $a.Name -ComponentID ms_tcpip -ErrorAction SilentlyContinue | Where-Object { $_.Enabled })",
    "  $hasV6 = [bool](Get-NetAdapterBinding -Name $a.Name -ComponentID ms_tcpip6 -ErrorAction SilentlyContinue | Where-Object { $_.Enabled })",
    "  if (-not $hasV4 -and -not $hasV6) { continue }",
    "  try {",
    "    $guid = $a.InterfaceGuid.ToLower()",
    '    $base = "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Dnscache\\InterfaceSpecificParameters\\$guid\\DohInterfaceSettings"',
    "    if ($hasV4) { Set-DnsClientServerAddress -InterfaceIndex $a.ifIndex -ServerAddresses $v4 }",
    "    if ($hasV6) { Set-DnsClientServerAddress -InterfaceIndex $a.ifIndex -ServerAddresses $v6 }",
    "    if ($hasV4) {",
    "      foreach ($ip in $v4) {",
    '        $p = "$base\\Doh\\$ip"',
    "        New-Item -Path $p -Force | Out-Null",
    "        New-ItemProperty -Path $p -Name 'DohFlags' -Value 1 -PropertyType QWord -Force | Out-Null",
    "      }",
    "    }",
    "    if ($hasV6) {",
    "      foreach ($ip in $v6) {",
    '        $p = "$base\\Doh6\\$ip"',
    "        New-Item -Path $p -Force | Out-Null",
    "        New-ItemProperty -Path $p -Name 'DohFlags' -Value 1 -PropertyType QWord -Force | Out-Null",
    "      }",
    "    }",
    "    if ($hasV4) { Set-DnsClientServerAddress -InterfaceIndex $a.ifIndex -ServerAddresses $v4 }",
    "    if ($hasV6) { Set-DnsClientServerAddress -InterfaceIndex $a.ifIndex -ServerAddresses $v6 }",
    '    Write-Host "Configured adapter: $($a.Name)"',
    "  } catch {",
    '    Write-Host "Skipped adapter $($a.Name): $($_.Exception.Message)"',
    "  }",
    "}",
    "ipconfig /flushdns > $null",
    "Write-Host ''",
    "Write-Host 'Verifying encrypted DNS...'",
    "$ok = (Resolve-DnsName example.com -Type A -DnsOnly -ErrorAction SilentlyContinue | Select-Object -First 1).IPAddress",
    "$blk = (Resolve-DnsName doubleclick.net -Type A -DnsOnly -ErrorAction SilentlyContinue | Select-Object -First 1).IPAddress",
    'Write-Host "example.com     -> $ok"',
    'Write-Host "doubleclick.net -> $blk (expected 0.0.0.0)"',
    "Write-Host ''",
    "Write-Host 'Done! AdblockDNS (DoH) is active.'",
    "Write-Host ''",
    `$ipsJson = (($v4 + $v6) | ForEach-Object { '"' + $_ + '"' }) -join ','`,
    `$chromeJson = '{"servers":[{"template":"' + $url + '","endpoints":[{"ips":[' + $ipsJson + ']}]}]}'`,
    "Write-Host 'Note for Chrome: Chrome ignores Windows custom DoH.'",
    "Write-Host 'In Chrome Settings > Privacy and security > Security > Use secure DNS > Custom, paste:'",
    'Write-Host "  $chromeJson"',
    ""
  ].join("\r\n");
}

function downloadWindowsScript(host, device) {
  const safe = device.name.replace(/[^\p{L}\p{N}.-]+/gu, "-").replace(/^-+|-+$/g, "") || "adblock";
  const file = new File([windowsScript(host, `https://${host}/dns-query/${device.token}`)], `${safe}.bat`, { type: "text/plain" });
  const blobUrl = URL.createObjectURL(file);
  const anchor = el("a", { href: blobUrl, download: file.name });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}

const section = (title, content) => el("section", { class: "group" }, [el("h2", { text: title }), content]);

const lines = (label, detail) => el("span", { class: "grow" }, [el("div", { text: label }), detail ? el("div", { class: "supporting", text: detail }) : null]);

const action = (symbol, label, onclick) => el("button", { class: "list-item action", type: "button", onclick }, [icon(symbol), el("span", { class: "grow", text: label })]);

function lastQuery(device) {
  return device.last_seen_at ? `Last query ${relativeTime(device.last_seen_at)}` : "Never used";
}

export function renderDevice(container, params) {
  barLead.append(iconButton("back", "Back", () => goBack("/settings")));
  const state = currentState();
  if (!state) return;
  const device = state.devices.find((item) => String(item.created_at) === params.id);
  if (!device) {
    const missing = emptyState("device", "Device not found", "It may have been removed on another device");
    missing.classList.add("page");
    container.append(missing);
    return;
  }
  const url = `https://${state.host}/dns-query/${device.token}`;
  const masked = `https://${state.host}/dns-query/${"•".repeat(8)}${device.token.slice(-5)}`;
  const value = el("span", { class: "grow" }, breakable(masked));
  let shown = false;
  const toggle = action("show", "Show address", () => {
    shown = !shown;
    value.replaceChildren(...breakable(shown ? url : masked));
    toggle.replaceChildren(icon(shown ? "hide" : "show"), el("span", { class: "grow", text: shown ? "Hide address" : "Show address" }));
  });
  const copy = action("copy", "Copy address", async () => {
    try {
      await navigator.clipboard.writeText(url);
      snackbar("Copied");
    } catch {
      snackbar(url);
    }
  });
  const copyChrome = action("copy", "Copy Chrome DNS config", async () => {
    const config = chromeDnsConfig(url);
    try {
      await navigator.clipboard.writeText(config);
      snackbar("Copied");
    } catch {
      snackbar(config);
    }
  });
  const rename = guarded(async () => {
    const name = await promptDialog("Rename device", device.name, { label: "Name", action: "Save" });
    if (!name) return;
    try {
      await renameDevice(device.token, name);
    } catch {
      snackbar("Something went wrong");
    }
  });
  const remove = guarded(async () => {
    if (!(await confirmDialog("Remove device", `"${device.name}" stops resolving through this app`, "Remove"))) return;
    goBack("/settings");
    try {
      await removeDevice(device.token);
    } catch {
      snackbar("Something went wrong");
    }
  });

  container.dataset.title = device.name;
  container.append(
    pageHead(device.name, lastQuery(device)),
    section(
      "DNS address",
      el("div", { class: "list" }, [
        el("div", { class: "list-item" }, value),
        toggle,
        copy,
        installsProfiles && el("a", { class: "list-item action", href: `/profile.mobileconfig?device=${device.created_at}` }, [icon("download"), el("span", { class: "grow", text: "Install Apple profile" })]),
        isWindows && copyChrome,
        isWindows && action("download", "Download Windows script", () => downloadWindowsScript(state.host, device)),
        isAndroid && el("a", { class: "list-item action", href: androidIntentUrl(url) }, [icon("open_in_new"), el("span", { class: "grow", text: "Open in Adblock" })])
      ])
    ),
    section("Device", el("div", { class: "list" }, [action("pencil", "Rename", rename), action("trash", "Remove device", remove)]))
  );
}

function devicesGroup(state) {
  const list = el("div", { class: "list" });
  if (state.devices.length > 0) {
    for (const device of state.devices) {
      list.append(el("a", { class: "list-item action", href: `/settings/devices/${device.created_at}`, "data-link": "" }, [lines(device.name, lastQuery(device))]));
    }
  } else {
    list.append(el("div", { class: "list-item" }, el("span", { class: "grow supporting", text: "No devices yet" })));
  }
  return section("Devices", list);
}

function themeRow() {
  const label = (mode) => ({ system: "System default", light: "Light", dark: "Dark" })[mode];
  const options = themeModes().map((mode) => ({ value: mode, label: label(mode) }));
  const value = el("div", { class: "supporting", text: label(themeMode()) });
  return el(
    "button",
    {
      class: "list-item action",
      type: "button",
      onclick: () =>
        chooseDialog("Theme", options, themeMode(), {
          onSelect: (next) => {
            value.textContent = label(next);
            setTheme(next);
          }
        })
    },
    el("span", { class: "grow" }, [el("div", { text: "Theme" }), value])
  );
}

export function renderSettings(container) {
  const state = currentState();
  if (!state) return;
  const logging = switchInput(state.settings.logEnabled, async (next) => {
    logging.disabled = true;
    try {
      await saveSettings({ logEnabled: next }, true);
    } catch {
      logging.checked = currentState().settings.logEnabled;
      snackbar("Something went wrong");
    } finally {
      logging.disabled = false;
    }
  });
  const add = guarded(async () => {
    const name = await promptDialog("Add device", "", { label: "Name", action: "Add" });
    if (!name) return;
    try {
      const device = await addDevice(name);
      if (device) navigate(`/settings/devices/${device.created_at}`);
    } catch {
      snackbar("Something went wrong");
    }
  });
  container.dataset.title = "Settings";
  setFab({ icon: "add", label: "Add device", onClick: add });
  container.append(
    pageHead("Settings"),
    section("Appearance", el("div", { class: "list" }, themeRow())),
    section("Privacy", el("div", { class: "list" }, el("label", { class: "list-item" }, [lines("Log DNS queries", "Auto-deleted after 24 hours"), logging]))),
    devicesGroup(state)
  );
}
