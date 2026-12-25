[Русский](README.ru.md) | [English](README.md) | [हिन्दी](README.hi.md) | [中文](README.zh.md)

# ModeSmith

**ModeSmith** (`modesmith`) — किसी भी ADE के ऊपर एक पोर्टेबल एजेंट-मोड परत: उपयोगकर्ता कार्य को सामान्य वाक्य में लिखता है, एजेंट इरादे के स्लॉट निकालता है, और स्क्रिप्ट निर्धारक रूप से मोड, चरण, परियोजना क्षेत्र, गुणवत्ता पैक और आवश्यक दस्तावेज़ चुनती है, प्रतिबंध जाँचती है, स्थिति रखती है और evidence छोड़ने नहीं देती।

सिस्टम भाषा मॉडल को प्रतिस्थापित नहीं करता और regex से अर्थ का अनुमान नहीं लगाता। ज़िम्मेदारी की सीमा इस प्रकार है:

- **एजेंट (मॉडल)** वाक्य को समझता है, सख़्त मार्ग कार्ड भरता है, आवश्यकता होने पर एक सटीक प्रश्न पूछता है और चरण पूरे करता है।
- **स्क्रिप्ट** कार्ड को रजिस्ट्री के अनुसार जाँचती है, `action + object` मैट्रिक्स लागू करती है, विश्वास और जोखिम को ध्यान में रखती है, परियोजना के गारंट जाँचती है, स्पष्टीकरण या अवरोध देती है, स्थिति, evidence और approvals सहेजती है।
- **ADE** निष्पादन का मालिक बना रहता है: मॉडल, नेटिव टूल्स, सैंडबॉक्स, Plan/Build, रहस्य और वैश्विक नीतियाँ। ModeSmith उन्हें नहीं हटाता।
- **परियोजना** अपनी प्रोफ़ाइल लाती है: क्षेत्र, कमांड, प्रतिबंध, गारंट और स्वीकृति नीति। वही मोड Android ऐप, वेब पोर्टल, डेस्कटॉप और डेटा पाइपलाइन में काम करता है।

## 1.0.0 में अब क्या काम करता है

| क्षमता | स्थिति |
|---|---|
| `action + object → मोड` रूटिंग | लागू: 57 मोड, 19 गुणवत्ता पैक, 12 परियोजना प्रोफ़ाइल; शब्दावली 15 क्रियाएँ × 62 वस्तुएँ |
| स्पष्टीकरण | विकल्पों सहित एक प्रश्न, प्रयास पर एक राउंड की सीमा |
| परियोजना गारंट | लागू: `DEMO-N`, `content_validation`, `scope_check`, `release_gate_checks` |
| Evidence | लागू: स्ट्रिंग और संरचित प्रकार `command`, `file`, `url`, `text` |
| Approvals | लागू: `approve` जर्नल, संक्रमणों के लिए एकबारगी `grant` |
| Plan / Build और वातावरण | लागू: capability detection — BB/OpenCode क्षमताओं की जाँच (Plan/Build, approvals, अधिकार), `native`/`adapter`/`fallback`/`unavailable` मैट्रिक्स; अपना `phase.json` केवल fallback के रूप में |
| Policy engine | लागू: अंतर्निहित नीति + `.agent/modes/policy.json` (पथ, कमांड, रहस्य, exec) |
| पढ़ने के टूल | लागू: `list_dir`, `read_file`, `search_files`, नीति और containment को ध्यान में रखते हुए |
| क्रिया-गेटवे | लागू: प्रोफ़ाइल की नामित कमांड के लिए `write_file` और `exec_command`, `routeId`, अधिकार, policy, approvals और ऑडिट के साथ |
| कमांड | लागू: `exec_command` प्रोफ़ाइल की नामित कमांड host पर `routeId`, अधिकार, policy, approvals और ऑडिट के साथ चलाता है; Docker-सैंडबॉक्स हटा दिया गया (आइसोलेशन ADE की ज़िम्मेदारी) |
| रहस्य | उपलब्ध होने पर OS keychain (`secret-tool` Linux / `security` macOS); अन्यथा प्रयोगात्मक fallback: स्थानीय AES-256-GCM vault, CLI `secrets`, नाम से प्रक्रिया में इंजेक्शन, आउटपुट में संपादन |
| MCP | लागू: केवल stdio (HTTP ट्रांसपोर्ट हटाया गया, ADR 0001) |
| स्किल कैटलॉग | लागू: 114 बंडल स्किल (53 अपने और 61 बाहरी) मैनिफ़ेस्ट और लाइसेंस सहित; मार्ग `decision.skills` (`skillRefs`/`optionalSkillRefs`) देता है; GitHub से मांग पर लोडिंग नहीं है |
| विधि पुस्तकालय | लागू: 18 डोमेन, 114 विधियाँ, 110 प्रामाणिक स्रोत, समीक्षा लेखांकन; मार्ग चरण के `methods` लौटाता है |
| Eval | लागू: राउटर के 310 परिदृश्य और predictions पर क्लासिफायर का eval |
| प्लगइन और अपडेट | लागू: BB एडाप्टर; OpenCode Psychoscript प्लगइन (Desktop में GUI पिल, सर्वर/वेब प्लगइन सूची में server भाग, TUI `/modesmith`), approvals और "GitHub से प्लगइन अपडेट करें"; इंस्टॉलर, runtime bootstrap और runtime अपडेट |
| ADE एकीकरण, इंस्टॉलर, स्तरित कॉन्फ़िग | आंशिक: BB/OpenCode प्लगइन, यूनिवर्सल क्रॉस-प्लेटफ़ॉर्म प्लगइन `integrations/universal-plugin` और `connect claude\|cursor\|codex\|generic` किसी भी MCP-समर्थित ADE से MCP व `modesmith-router` स्किल जोड़ते हैं; स्तरित policy और लोकल प्रोजेक्ट प्रोफ़ाइल |

## त्वरित शुरुआत

Node.js 22+ आवश्यक है (26 पर जाँचा गया; CI मैट्रिक्स: 22/24/26), कोई बाहरी निर्भरता नहीं है।
स्थिति 1.0.0: CI Ubuntu और Windows × Node 22/24/26 की जाँच करता है, जिसमें OpenCode प्लगइन smoke वाला `plugin` job भी है; रिलीज़ टैग `bb-plugin/v1.0.0` हरे CI के बाद `HEAD` पर लगता है, जाँच — `npm run release:guard`; चेकलिस्ट और परिणाम — [docs/release-1.0.md](docs/release-1.0.md), CI इतिहास — [docs/ci-cd-audit-2026-12-24.md](docs/ci-cd-audit-2026-12-24.md)।

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

दस्तावेज़:

- [ROUTER.md](ROUTER.md) — एजेंट के लिए प्रोटोकॉल;
- [catalog/routing/classifier-guide.md](catalog/routing/classifier-guide.md) — स्लॉट कैसे भरें;
- [docs/integration.md](docs/integration.md) — कार्यशील परियोजनाओं से जोड़ना;
- [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) — MCP, गेटवे और स्किल कैटलॉग;
- [docs/architecture.md](docs/architecture.md) — आर्किटेक्चर और निर्णय;
- [docs/adding-a-mode.md](docs/adding-a-mode.md) — नया मोड जोड़ना।

## प्लगइन इंस्टॉल गाइड (उपयोगकर्ताओं के लिए)

### OpenCode (ModeSmith Psychoscript प्लगइन: GUI, server और TUI)

आवश्यकताएँ: OpenCode 2.6.5 (Psychoscript GUI contract 1.22), Node.js 22+, `PATH` में `git` और पहली बार GitHub तक पहुँच (या पहले से runtime)। कंपोज़र पिल Desktop ऐप्स में चलती है; सर्वर वेब संस्करण रिमोट सर्वर से बाहरी GUI प्लगइन नहीं चलाता, इसलिए ModeSmith को «सेटिंग्स → प्लगइन» और `/api/plugin` में सर्वर प्लगइन के रूप में दिखाता है, जबकि TUI में स्थिति दिखाने वाली `/modesmith` कमांड उपलब्ध है।

1. **रिपॉज़िटरी क्लोन से:**

```powershell
node integrations/opencode-plugin/install.mjs
opencode reload
```

क्लोन न हो तो स्टैंडअलोन इंस्टॉलर डाउनलोड करें — वह GitHub से प्लगइन फ़ाइलें और runtime लेता है:

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -OutFile install-modesmith.mjs
node install-modesmith.mjs
opencode reload
```

2. **इंस्टॉलर क्या करता है:** `plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs` और `package.json` को `~/.config/opencode/plugins/modesmith` में कॉपी करता है (पुरानी `./gui-experimental.cjs` एक्सपोर्ट वाली इंस्टॉल माइग्रेट होती है और पुरानी `gui-experimental*.cjs` हटाई जाती हैं); `~/.modesmith/opencode-plugin.json` (`root`, `target`, `skillsDir`) लिखता है; `modesmith-router` को `~/.config/opencode/skills/modesmith-router/SKILL.md` में इंस्टॉल करता है; डिफ़ॉल्ट रूप से नेटिव `modesmith/` कैटलॉग न्यूनतम रखता है (रूट स्किल MCP `get_skill` से मांग पर लोड होते हैं) और `--all-skills` पूर्ण सिंक चालू करता है; runtime न हो तो `~/.modesmith/runtime` को पिन किए commit (टैग `bb-plugin/v1.0.0` रिलीज़ लेबल है) से क्लोन करता है (`node` और `git` चाहिए; env: `MODESMITH_NODE`, `MODESMITH_GIT`, `MODESMITH_RUNTIME_DIR`, `MODESMITH_REPO_URL`, `MODESMITH_REPO_COMMIT` (alias `MODESMITH_REPO_REF`), `MODESMITH_RAW_BASE`, `MODESMITH_UPDATE_REF` (प्लगइन अपडेट स्रोत के override केवल `MODESMITH_TRUST_UPDATE_OVERRIDE=1` के साथ; डिफ़ॉल्ट रूप से पिन किया रिलीज़ टैग और `checksums.json` का SHA-256), `OPENCODE_CONFIG`, `OPENCODE_SKILLS_DIR`)।

3. **पहला रन और जाँच:** OpenCode Desktop को पूरा बंद कर फिर खोलें (या Extensions → Plugins में `modesmith` का Reload दबाएँ) और `opencode reload` चलाएँ। पहले रन पर या प्लगइन फ़ाइलें बदलने के बाद OpenCode SHA से trust रीसेट करता है और **Enable plugin "ModeSmith"?** दिखाता है — **Enable** दबाएँ (या Settings → Extensions → Plugins में ModeSmith चालू करें), वरना पिल नहीं दिखेगी। चालू होने पर Desktop में कंपोज़र के ऊपर `ModeSmith ON`/`OFF` पिल दिखती है जिसके मेनू में MCP टॉगल, pending approvals, **“GitHub से प्लगइन अपडेट करें”** और स्थिति है; पैलेट कमांड और `/modesmith on|off|update|status|pending` भी उपलब्ध हैं। सर्वर/वेब संस्करण में पिल बटन नहीं होता (OpenCode web बाहरी GUI प्लगइन नहीं चलाता), पर प्लगइन «सेटिंग्स → प्लगइन», `opencode plugin list` और `/api/plugin` में `features: { server: true, tui: true, gui: true }` के साथ दिखता है; TUI में `/modesmith` स्थिति दिखाता है। `ModeSmith !` पर `~/.modesmith/opencode-plugin-health.json`, `~/.local/share/opencode/log/opencode.log` और `node src/cli.mjs doctor --client opencode` जाँचें।

4. **GitHub से अपडेट:** पिल मेनू में **“GitHub से प्लगइन अपडेट करें”** चुनें (या `install.mjs` दोबारा चलाएँ — इंस्टॉल idempotent है)। Helper `raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin` से `plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs`, `package.json` और `SKILL.md` डाउनलोड करता है, manifest/export, `init.js`/`helper.js` का CommonJS और `server.mjs`/`tui.mjs` का ESM syntax जाँचता है, temp फ़ाइलों से atomically बदलता है (त्रुटि पर rollback), पुरानी `gui-experimental*.cjs` हटाता है और स्किल्स सिंक करता है। फिर OpenCode restart करें या Reload चलाएँ और यदि OpenCode फिर trust पूछे तो **Enable** पुष्टि करें (फ़ाइल hashes बदले हैं)। नेटवर्क न होने पर इंस्टॉलर मौजूदा वैध इंस्टॉल रखता है और असंगत legacy बंडल नहीं लगाता। फ़्लैग: `--dry-run`, `--root <root>`, `--target <dir>`, `--skills-dir <dir>`, `--all-skills`, `--no-bootstrap`; हटाने के लिए plugin dir और `modesmith-router` हटाएँ, फिर `opencode reload` (ज़रूरत पर `node src/cli.mjs disconnect opencode`)।

### BB (ModeSmith एडाप्टर)

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

या लोकल चेकआउट से: `bb plugin install path:<modesmith-root> --plugin modesmith`. BB साइडबार में **ModeSmith** पेज खोलें: Project में MCP/profile/skills तैयारी, Approvals में pending requests, Diagnostics में runtime संस्करण और **“Update runtime”** बटन (runtime को पिन किए `RUNTIME_UPDATE_TAG`/`RUNTIME_UPDATE_COMMIT` से अपडेट करता है और commit मेल न खाने पर रोलबैक करता है; न होने पर पिन किए टैग `bb-plugin/v1.0.0` से क्लोन करता है (2026-12-24 को प्रकाशित; देखें [docs/ci-cd-audit-2026-12-24.md](docs/ci-cd-audit-2026-12-24.md))।

### कोई भी ADE (यूनिवर्सल क्रॉस-प्लेटफ़ॉर्म प्लगइन)

`integrations/universal-plugin/` (Windows, macOS, Linux; Node.js 22+) ModeSmith को किसी भी MCP-समर्थित ADE से जोड़ता है:

```powershell
node integrations/universal-plugin/install.mjs                         # auto: BB/OpenCode/Claude/Cursor/Codex/Windsurf/Gemini/VS Code
node integrations/universal-plugin/install.mjs --client cursor --root <प्रोजेक्ट>
node integrations/universal-plugin/install.mjs --client generic --config <फ़ाइल> --format json --top-key mcpServers
node integrations/universal-plugin/install.mjs status --root <प्रोजेक्ट>
node integrations/universal-plugin/install.mjs uninstall --root <प्रोजेक्ट>
```

प्लगइन idempotent रूप से MCP कॉन्फ़िग (JSON `mcpServers`/`servers` `--top-key` के साथ या managed TOML ब्लॉक) और `modesmith-router` स्किल लिखता है, बैकअप बनाता है, `--dry-run`, `--skill <फ़ाइल>`, `--no-bootstrap` समर्थित करता है; लोकल runtime न हो तो `~/.modesmith/runtime` को पिन किए टैग `bb-plugin/v1.0.0` से क्लोन करता है (2026-12-24 को प्रकाशित)। विवरण — [integrations/universal-plugin/README.md](integrations/universal-plugin/README.md)।

## अभी उपयोग कैसे करें

### CLI

```text
node src/cli.mjs validate
node src/cli.mjs projects
node src/cli.mjs doctor [--root <dir>] [--project <id>] [--client <claude|cursor|codex|opencode>]
node src/cli.mjs init-project --project <id> --root <path> [--dry-run]
node src/cli.mjs plan --proposal <file|-> [--project <id>]
node src/cli.mjs route --proposal <file|-> [--project <id>] [--task <id>] [--save]
node src/cli.mjs capabilities [--root <dir>]
node src/cli.mjs phase show [--root <dir>]
node src/cli.mjs phase set <plan|build> [--root <dir>]
node src/cli.mjs status [--root <dir>] [--skills-dir <dir>] [--project <id>]
node src/cli.mjs advance --task <id> --evidence key=value|json [--evidence-file <json>] [--note "..."] [--root <path>]
node src/cli.mjs approve --task <id> --action <action> --scope "<scope>" [--note "..."]
node src/cli.mjs approval init|status [--file <path>]
node src/cli.mjs transition --task <id> --to <mode> --reason "<कारण>" [--approved] [--grant <approval-id>] [--area <id>] [--input key=value ...]
node src/cli.mjs secrets init|set <name>|list|remove <name> [--vault <file>]   # OS keychain या experimental fallback, ADR 0001
node src/cli.mjs task list
node src/cli.mjs task show --task <id>
node src/cli.mjs task pending
node src/cli.mjs task prune --older-than-days 30 [--apply]
node src/cli.mjs task cancel --task <id> [--reason "<कारण>"]
node src/cli.mjs rollback --task <id> [--write-id <id>] [--root <dir>]
node src/cli.mjs preferences show
node src/cli.mjs setup plan --root <path>
node src/cli.mjs setup apply --root <path> [--apply] [--connect]
node src/cli.mjs skills list
node src/cli.mjs skills sync opencode [--root <dir>] [--dry-run] [--all]
node src/cli.mjs skills search --query "<text>"
node src/cli.mjs mcp-config --client <claude|cursor|codex|generic> [--root <dir>] [--library <dir>]
node src/cli.mjs connect <claude|cursor|codex|generic> [--root <dir>] [--library <dir>] [--dry-run]
node src/cli.mjs mcp [--root <dir>] [--tasks-dir <dir>] [--skills-dir <dir>] [--project <id>]
node integrations/universal-plugin/install.mjs [--client auto|bb|opencode|claude|cursor|codex|generic] [--root <प्रोजेक्ट>] [--dry-run]
```

`plan` — Plan mode के लिए read-only मोड: मार्ग, दस्तावेज़ और प्रश्न लौटाता है, पर कुछ भी नहीं लिखता और `routeId` नहीं देता। `route --save`/`route_task` — Build: कार्य बनाता है और `routeId` देता है, जिसकी आवश्यकता क्रिया-गेटवे को होती है।

सभी कमांड JSON प्रिंट करती हैं। त्रुटियाँ भी JSON में प्रिंट होती हैं (`{ "ok": false, "error": { "code", "message" } }`)।

UI भाषा: `--lang en` या `MODESMITH_LANG=en` से CLI/MCP सहायता, त्रुटियाँ और संदेश अंग्रेज़ी में आते हैं। मोड/विधि/स्किल कैटलॉग रूसी में रहता है; अंग्रेज़ी UI पर हर उत्तर में `language` ब्लॉक (`ui`, `catalog`, `mixed`, `note`) होता है। विवरण — [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md#язык-интерфейса-и-каталога-i18n)।

मार्ग कार्ड का उदाहरण:

```json
{
  "project": "demo-android",
  "action": "add",
  "object": "feature",
  "confidence": 0.92,
  "scope": { "area": "app" },
  "alternatives": [],
  "assumptions": [],
  "inputs": {}
}
```

```powershell
node src/cli.mjs route --proposal proposal.json --save
```

पहली बार `--save` के साथ बुलाने पर कार्य बनता है, उसका id `decision.taskId` में और `routeId` `decision.routeId` में लौटाया जाता है। आगे के स्पष्टीकरण, निरंतरता और संक्रमण `--task <id>` का उपयोग करते हैं। डिफ़ॉल्ट रूप से स्थिति वर्तमान निर्देशिका की `.agent/modes/tasks` में रहती है (या `--tasks-dir` / `AGENT_MODES_TASKS_DIR` में)।

### MCP

- stdio: `node src/cli.mjs mcp --root <project> --project <id>`;
- टूल्स: `get_phase`, `get_capabilities`, `list_dir`, `read_file`, `search_files`, `list_methods`, `search_methods`, `get_method`, `methods_due`, `plan_task`, `route_task`, `get_task`, `list_tasks`, `advance_task`, `request_approval`, `transition_task`, `write_file`, `exec_command`, `search_skills`, `list_skills`, `get_skill`, `get_stage_briefing`.

विवरण — [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) में।

**BB और OpenCode प्लगइन।** BB के लिए: `bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith` (या `bb plugin install path:<repo> --plugin modesmith`) — MCP सेट करता है, ModeSmith टॉगल और `modesmith-router` स्किल जोड़ता है; चेकआउट न होने पर runtime `~/.modesmith/runtime` में क्लोन होता है। OpenCode के लिए: `node integrations/opencode-plugin/install.mjs` Psychoscript प्लगइन इंस्टॉल करता है (`plugin.toml`, `init.js`, `helper.js`, `server.mjs`, `tui.mjs`, `package.json`): Desktop में GUI पिल, सर्वर/वेब प्लगइन सूची और `/api/plugin` के लिए server भाग, और TUI में `/modesmith` कमांड; साथ में `modesmith-router` स्किल और ज़रूरत पर runtime भी लाता है; डिफ़ॉल्ट रूप से नेटिव `modesmith` कैटलॉग न्यूनतम रहता है (स्किल्स MCP `get_skill` से रूट के अनुसार लोड होते हैं), जबकि `--all-skills` या `skills sync opencode --all` पूर्ण नेटिव सिंक चालू करते हैं; `disconnect opencode` केवल वही प्रबंधित डायरेक्टरी हटाता है। `plan_task`/`route_task` `decision.skills` लौटाते हैं: मोड के bundled स्किल और उपयोगकर्ता के लोकल स्किल (`~/.modesmith/skills`) जो कार्य-संदर्भ से मेल खाते हैं; बदलाव से पहले एजेंट को अनिवार्य स्किल `get_skill({ id, routeId })` से लोड करने होते हैं: जब तक मार्ग के सभी स्किल लोड नहीं होते, `write_file`/`exec_command` गेटवे `SKILL_NOT_LOADED` लौटाता है। GitHub से मांग पर लोडिंग नहीं है; यदि दिशा 57 मोड से बाहर है, तो मार्ग `methodSuggestions` लौटाता है। विवरण: [integrations/bb-plugin/README.md](integrations/bb-plugin/README.md) और [integrations/opencode-plugin/README.md](integrations/opencode-plugin/README.md)।

**अन्य MCP क्लाइंट।** Claude Code, Codex और Cursor के लिए `connect claude|cursor|codex` जनरेटर (या बिना लिखे `mcp-config --client ...`) है: यह प्रोजेक्ट का MCP कॉन्फ़िग (`.mcp.json`, `.cursor/mcp.json`, managed `.codex/config.toml` ब्लॉक) और `modesmith-router` स्किल बैकअप के साथ बनाता है और दूसरी कुंजियाँ नहीं खोता; `disconnect` केवल अपनी प्रविष्टियाँ हटाता है। कोई भी अन्य MCP-समर्थित ADE `connect generic --config <फ़ाइल>` (`--format json|toml`, `--top-key`, `--type stdio`, `--skill`) या यूनिवर्सल प्लगइन `integrations/universal-plugin/install.mjs --client auto` (Windsurf, Gemini, VS Code, BB/OpenCode आदि) से जुड़ता है। `doctor [--client <id>]` OS/Node, प्रोजेक्ट, चरण, वातावरण क्षमताएँ और हर MCP क्लाइंट की जाँच करता है; हर चेतावनी में सुधार की सटीक कमांड होती है। OS/ADE समर्थन मैट्रिक्स — [docs/support-matrix.md](docs/support-matrix.md)।

## परियोजना का निर्धारण

`detectProject` worktree और नेस्टेड निर्देशिकाओं का समर्थन करता है:

1. चर `AGENT_MODES_PROJECT`;
2. ट्री में ऊपर की ओर मार्कर `.agent/modes/project.json`;
3. git remote `origin` (प्रोफ़ाइल के `gitRemoteNames` से तुलना);
4. फ़ॉलबैक विकल्प के रूप में रूट/वर्तमान निर्देशिका का नाम।

परियोजना में मार्कर बनाएँ: `node src/cli.mjs init-project --project <id> --root <path>` (`--dry-run` है; दूसरे का मार्कर ओवरराइट नहीं होता)।

## राउटर के निर्णय

| स्थिति | कब आती है | एजेंट क्या करता है |
|---|---|---|
| `ready` | एक स्वीकार्य मोड, विश्वास सीमा से कम नहीं, अनिवार्य इनपुट और परियोजना गारंट पास | `docs` पढ़ता है, चरणों के अनुसार काम करता है |
| `ready_with_assumption` | मोड मध्यम विश्वास या मान्यताओं के साथ चुना गया | काम करता है, महत्वपूर्ण मान्यता होने पर उसे बताता है |
| `needs_clarification` | अस्पष्ट मार्ग, कम विश्वास, क्षेत्र या अनिवार्य इनपुट या परियोजना इनपुट (जैसे `DEMO-N`) की कमी | विकल्पों सहित एक प्रश्न पूछता है और उत्तर राउटर को लौटाता है |
| `blocked` | स्पष्टीकरण की सीमा समाप्त, विकल्प-रहित असमर्थित संयोजन, पूर्ण हो चुका कार्य | काम शुरू नहीं करता, कारण समझाता है |

डिफ़ॉल्ट नीति (`catalog/routing/policy.json`):

- `autoProceedConfidence: 0.78`, `midConfidence: 0.55`;
- "संरक्षित" मोड (`risk: "guarded"`) के लिए मध्यम विश्वास पर्याप्त नहीं है — ऊँची सीमा या स्पष्टीकरण आवश्यक है;
- मार्ग प्रयास पर अधिकतम एक स्पष्टीकरण राउंड: उत्तर के बाद भी मार्ग अस्पष्ट रहे तो कार्य अवरुद्ध हो जाता है;
- स्पष्टीकरण में अधिकतम चार विकल्प; अधिक उम्मीदवार हों तो अतिरिक्त `truncated` फ़्लैग के साथ छोड़ दिए जाते हैं।

## मोड

| मोड | उद्देश्य | जोखिम | क्षेत्र नीति | पैक |
|---|---|---|---|---|
| `bug-fix` | दोष पुनः उत्पन्न करना, कारण खोजना, ठीक करना, टेस्ट से पुष्टि करना | reversible | required | क्षेत्र/परियोजना से |
| `feature-delivery` | योजना, लंबवत स्लाइस, जाँच, समीक्षा | reversible | required | क्षेत्र/परियोजना से |
| `security-review` | read-only मोड में ऑडिट: आक्रमण सतह, baseline, मैनुअल विश्लेषण, सत्यापन | guarded | project | परियोजना के सभी |
| `security-fix` | भेद्यता का पैच, जाँच, पुनः ऑडिट | guarded | required | क्षेत्र/परियोजना से |
| `code-review` | diff की समीक्षा: दोष, अनुबंध, टेस्ट, निर्णय | reversible | optional | क्षेत्र/परियोजना से |
| `data-pipeline` | गुणवत्ता जाँच और वापसी के साथ डेटा संग्रह/प्रसंस्करण में बदलाव | guarded | optional | `data` |
| `data-incident` | डेटा विफलता की जाँच और पुनर्प्राप्ति | guarded | optional | `data` |
| `course-production` | स्रोतों से शैक्षिक सामग्री, पुनर्लेखन और पैकेजिंग तक | guarded | project | `content` |
| `content-edit` | पाठ्यक्रम को फिर से लिखे बिना मौजूदा शैक्षिक सामग्री में सटीक संपादन | reversible | project | `content` |
| `data-quality-review` | पाइपलाइन बदले बिना डेटा की गुणवत्ता, उत्पत्ति और समय-सत्यता का ऑडिट | reversible | optional | `data` |
| `ui-prototype` | परिदृश्य से इंटरैक्टिव प्रोटोटाइप और कार्यान्वयन को हस्तांतरण तक | reversible | required | क्षेत्र/परियोजना से |
| `research-and-verify` | प्रश्न, स्रोत, प्रमाण तालिका, रिपोर्ट | reversible | project | परियोजना के सभी |
| `docs-update` | दस्तावेज़ों का कोड से मिलान और अद्यतन | reversible | optional | क्षेत्र/परियोजना से |
| `release-gate` | रिलीज़ जाँचें और go/no-go निर्णय | guarded | project | परियोजना के सभी |
| `communication-materials` | व्यावसायिक पाठ और संचार: पत्र, लेख, प्रस्तुति, रिपोर्ट, सार | reversible | optional | `office` |
| `text-editing` | मौजूदा पाठ का संपादन, प्रूफ़रीडिंग और संक्षेपण | reversible | optional | `office` |
| `translation-localization` | शब्दावली और QA के साथ अनुवाद व स्थानीयकरण | reversible | optional | `office` |
| `meeting-and-protocol` | बैठकें, एजेंडा, मिनट्स, निर्णय और फ़ॉलो-अप | reversible | optional | `office` |
| `planning-and-okr` | योजना, OKR, समय-सारिणी, रोडमैप और चेकपॉइंट | reversible | optional | `office` |
| `comparison-and-decision` | मानदंडों से विकल्पों की तुलना और तर्कसंगत सुझाव | reversible | optional | `office` |
| `book-package` | पुस्तक पैकेज: आयात, विषय-सूची, फ़ुटनोट, अखंडता, पैकेजिंग | guarded | optional | `publishing` |
| `content-review` | सामग्री समीक्षा, तथ्य जाँच, तर्क और प्राथमिक सुधार सूची | reversible | project | `content` |
| `assessment-design` | टेस्ट, कार्य, परीक्षा, उत्तर कुंजी और रूब्रिक | reversible | optional | `content` |
| `engineering-standards-check` | GOST/ESKD/ESTD/DIN के अनुसार नामकरण और पदनाम की जाँच | guarded | optional | `engineering` |
| `finance-review` | बजट, अनुमान, यूनिट अर्थशास्त्र, योजना-वास्तविकता और संवेदनशीलता | guarded | project | `finance` |
| `refactor` | व्यवहार बदले बिना रिफैक्टरिंग: baseline, चरण, सत्यापन | reversible | optional | क्षेत्र/परियोजना से |
| `dependency-upgrade` | निर्भरता अपडेट: changelog, संगतता, lockfile, वापसी | guarded | optional | क्षेत्र/परियोजना से |
| `performance-improvement` | प्रदर्शन सुधार: baseline, अड़चन, पहले/बाद के माप | reversible | optional | क्षेत्र/परियोजना से |
| `migration` | डेटा या प्लेटफ़ॉर्म माइग्रेशन: योजना, dry-run, अखंडता, वापसी | guarded | optional | क्षेत्र/परियोजना से |
| `config-and-ci` | कॉन्फ़िगरेशन, CI और इन्फ़्रास्ट्रक्चर: diff, सत्यापन, वापसी, रहस्य | guarded | optional | क्षेत्र/परियोजना से |
| `test-authoring` | टेस्ट डिज़ाइन और जोड़ना: जोखिम, डेटा, विफलता प्रमाण | reversible | optional | क्षेत्र/परियोजना से |
| `root-cause-analysis` | घटना समीक्षा: टाइमलाइन, मूल कारण, कार्रवाई, सत्यापन | guarded | optional | क्षेत्र/परियोजना से |
| `contract-risk-review` | अनुबंध जोखिम समीक्षा: खंड, कमियाँ, वकील के प्रश्न | guarded | project | `legal` |
| `compliance-and-privacy-review` | अनुपालन और गोपनीयता: डेटा मैप, आवश्यकताएँ, कमियाँ, योजना | guarded | project | `legal` |
| `requirements-and-specification` | आवश्यकताएँ और TZ: दायरा, परिदृश्य, स्वीकृति मानदंड, ट्रेसबिलिटी | guarded | optional | `engineering` |
| `process-quality-review` | प्रक्रिया और गुणवत्ता ऑडिट: मैप, जोखिम, निष्कर्ष, सुधारात्मक कार्रवाई | guarded | project | `management` |
| `marketing-and-brand` | मार्केटिंग और ब्रांड: दर्शक, पोज़िशनिंग, ऑफ़र, नामकरण | reversible | optional | `marketing` |
| `health-information-review` | स्वास्थ्य जानकारी: प्रमाण, स्पष्टता, सुरक्षा | guarded | project | `health` |
| `creative-brief` | क्रिएटिव ब्रीफ़ और मीडिया: विचार, संरचना, स्क्रिप्ट, अधिकार और सुलभता | reversible | optional | `creative` |
| `article-writing` | लेख लेखन: कोण, दस्तावेज़, संरचना, ड्राफ्ट, समीक्षा, आवाज़, रूब्रिक, तथ्य जाँच, पैकेजिंग | reversible | optional | `editorial` |
| `academic-research` | शैक्षणिक शोध: NIR, कोर्सवर्क, थीसिस — आवश्यकताएँ, स्रोत, विधि, ड्राफ्ट, सत्यापन, प्रारूप और बचाव | guarded | optional | `academic` |
| `academic-practice` | प्रैक्टिस और प्रैक्टिस रिपोर्ट: कार्य, डायरी, रिपोर्ट, परिशिष्ट, जाँच और बचाव | guarded | optional | `academic` |
| `academic-written-work` | शैक्षणिक लिखित कार्य: रेफ़रेट, निबंध, भाषण — स्रोत, योजना, लेखकीय पाठ, जाँच और जमा | reversible | optional | `academic` |
| `academic-session` | परीक्षा सत्र: परीक्षा नक्शा, तैयारी योजना, सामग्री, स्व-परीक्षण, तैयारी और ईमानदारी | reversible | optional | `academic` |
| `academic-defense` | कार्य की रक्षा: भाषण, स्लाइड, उत्तर, पूर्वाभ्यास और पैकेज | reversible | optional | `academic` |
| `b2b-demand-gen` | B2B demand generation: ICP और अकाउंट, ABM, MQL/SQL, lead scoring, outbound, वेबिनार, पार्टनर | reversible | optional | `digital-marketing` |
| `content-marketing` | कंटेंट मार्केटिंग: फ़नल, संपादकीय योजना, ब्रीफ़, उत्पादन, वितरण, repurposing | reversible | optional | `digital-marketing` |
| `email-lifecycle` | Email और lifecycle: सेगमेंट, ट्रिगर फ़्लो, onboarding, win-back, deliverability, सहमति | reversible | optional | `digital-marketing` |
| `landing-cro` | लैंडिंग कन्वर्ज़न और CRO: ऑडिट, ऑफ़र, प्रमाण, फ़ॉर्म, गति, परिकल्पना, A/B टेस्ट | reversible | optional | `digital-marketing` |
| `marketing-analytics` | मार्केटिंग एनालिटिक्स: KPI ट्री, UTM/इवेंट, एट्रिब्यूशन, डेटा गुणवत्ता, रिपोर्ट, डैशबोर्ड | reversible | optional | `digital-marketing` |
| `marketing-strategy` | मार्केटिंग रणनीति: बाज़ार और ICP, ऑफ़र, चैनल, मीडिया प्लान, फ़नल, KPI | reversible | project | `digital-marketing` |
| `marketplace-growth` | मार्केटप्लेस और e-commerce: प्रोडक्ट कार्ड, कीवर्ड, मूल्य और प्रमोशन, विज्ञापन, समीक्षाएँ, बिक्री | reversible | optional | `digital-marketing`, `ecommerce` |
| `paid-acquisition` | पेड ट्रैफ़िक: यूनिट अर्थशास्त्र, अभियान संरचना, दर्शक, क्रिएटिव, बजट, ट्रैकिंग | guarded | optional | `digital-marketing` |
| `product-marketing` | Product marketing और लॉन्च: पोज़िशनिंग, messaging map, battlecards, लॉन्च योजना, sales enablement | reversible | optional | `digital-marketing` |
| `retention-loyalty` | प्रतिधारण और लॉयल्टी: कोहोर्ट और churn, onboarding, win-back, लॉयल्टी, रेफ़रल, NPS | reversible | optional | `digital-marketing`, `ecommerce` |
| `seo-growth` | SEO और ऑर्गेनिक ग्रोथ: तकनीकी SEO, कीवर्ड और इरादा, कंटेंट प्लान, माइग्रेशन, मापन | reversible | optional | `digital-marketing` |
| `social-media-pr` | सोशल मीडिया, PR और प्रतिष्ठा: रणनीति, कंटेंट, कम्युनिटी, इन्फ़्लुएंसर, PR, निगरानी, संकट | reversible | optional | `digital-marketing` |

मोड की पूर्ण कार्यप्रणालियाँ `catalog/modes/<id>/MODE.md` में हैं; बंडल स्किल निष्पादन चेकलिस्ट जोड़ते हैं, और बदलाव से पहले गेटवे मार्ग के स्किल लोड करने की मांग करता है।

## गुणवत्ता पैक

`academic`, `android`, `web`, `desktop`, `data`, `content`, `digital-marketing`, `ecommerce`, `editorial`, `node-cli`, `office`, `publishing`, `engineering`, `finance`, `legal`, `health`, `marketing`, `management`, `creative` — `catalog/packs/<id>/PACK.md` में। पैक परियोजना के क्षेत्र (`areas[].qualityPacks`) से चुना जाता है; क्षेत्र निर्धारित न हो तो परियोजना के `qualityPacks` से; जिन मोड में `relevantPacks` हैं (जैसे `course-production` → `content`) उनमें चयन प्रासंगिक पैक तक सीमित रहता है।

## परियोजना प्रोफ़ाइल और गोपनीयता

सार्वजनिक रिपॉज़िटरी में केवल सिंथेटिक डेमो-प्रोफ़ाइल `catalog/projects/demo-*.json` हैं। वास्तविक परियोजना अपनी प्रोफ़ाइल `<project>/.agent/modes/profile.json` में रखती है; वह पुस्तकालय में मिल जाती है और उस परियोजना में CLI/MCP चलाने पर अपने रूट (और नेस्टेड निर्देशिकाओं) को स्वतः बाँध देती है। मार्कर `.agent/modes/project.json` में `{"project":"<id>"}` रहता है और यह स्पष्ट परियोजना चयन के लिए आवश्यक है, जैसे बाहरी `AGENT_MODES_PROFILE` के साथ काम करते समय। इस प्रकार सार्वजनिक रिपॉज़िटरी किसी विशेष कार्यशील परियोजना पर निर्भर नहीं होती।

| डेमो-प्रोफ़ाइल | क्षेत्र | गुणवत्ता पैक | Owner gate | परियोजना गारंट |
|---|---|---|---|---|
| `demo-android` | `app` (Android), `content` (सामग्री और पुस्तक पाइपलाइन) | `android`, `content`, `data` | हाँ | `release-gate/checks` अतिरिक्त रूप से `release_gate_checks` माँगता है |
| `demo-web` | `web`, `content`, `data` | `web`, `content`, `data` | हाँ | `course-production/package` अतिरिक्त रूप से `content_validation` माँगता है |
| `demo-desktop` | `app`, `content`, `harness` | `desktop`, `content` | हाँ | कोड परिवर्तन के अंतिम चरणों पर `scope_check`; `release-gate/checks` पर `scope_check`, `port_check`, `verify` |
| `demo-data` | `data`, `web` | `data`, `web` | नहीं; उत्पादन डेटा, backfill, डिप्लॉय, मैनुअल सत्यापन के लिए स्वीकृतियाँ | किसी भी मार्ग के लिए `inputs.ticket` `DEMO-N` प्रारूप में आवश्यक |
| `demo-office` | `documents`, `books`, `learning` | `office`, `publishing`, `content` | हाँ | — |
| `demo-publishing` | `books`, `courses` | `publishing`, `content` | हाँ | — |
| `demo-engineering` | `standards`, `docs` | `engineering`, `office` | हाँ | — |
| `demo-finance` | `finance`, `reports` | `finance`, `office` | हाँ | — |
| `demo-editorial` | `articles` | `editorial`, `office` | हाँ | — |
| `demo-marketing` | `strategy`, `seo`, `ads`, `email`, `analytics`, `social` | `digital-marketing`, `marketing`, `web`, `content`, `data` | हाँ | — |
| `demo-ecommerce` | `storefront`, `marketplace`, `promo`, `retention`, `analytics` | `ecommerce`, `digital-marketing`, `marketing`, `web`, `data` | हाँ | — |
| `demo-university` | `assignments`, `research`, `practice`, `session`, `defense` | `academic`, `content`, `office` | हाँ | — |

गारंट `project.guards` में दिए जाते हैं और स्क्रिप्ट द्वारा जाँचे जाते हैं: इनपुट गारंट रूटिंग के समय (अन्यथा `project_guard_input`), evidence गारंट `advance` के समय (चरण के `requiredEvidence` में जुड़ते हैं)। वास्तविक परियोजना जोड़ने का विवरण [docs/integration.md](docs/integration.md) में है।

## स्थिति, evidence और स्वीकृतियाँ

फ़ाइल `.agent/modes/tasks/<id>.json` स्थिति, मोड, चरण, क्षेत्र, पैक, अधिकार, approvals, इनपुट, मान्यताएँ, decisions, evidence, इतिहास, `routeId` और स्पष्टीकरण काउंटर रखती है।

**Evidence.** `advance` केवल कुंजियों की उपस्थिति नहीं, बल्कि सामग्री भी जाँचता है:

- स्ट्रिंग — 8 अक्षरों से कम नहीं और "ठीक/तैयार/हो गया" जैसी नहीं;
- `{ "type": "command", "command": "...", "exitCode": 0, "output": "..." }`;
- `{ "type": "file", "path": "..." }` — `--root` के भीतर फ़ाइल, आकार और SHA-256 सहेजे जाते हैं;
- `{ "type": "url", "url": "https://..." }`, `{ "type": "text", "text": "..." }`.

**स्वीकृतियाँ।** `approve` कार्य के जर्नल में अनुमति लिखता है। `requiresApproval: true` वाले संक्रमण के लिए `--approved` और एकबारगी `--grant <approval.id>` आवश्यक हैं। owner gate या `write` approval वाली परियोजनाओं में `write_file` के लिए `action: "write"` और कवर करने वाला `scope` लेकर `approve` आवश्यक है।

**संक्रमण।** केवल `catalog/routing/transitions.json` के अनुसार अनुमत हैं; स्वीकृति और grant, लक्ष्य मोड के अनिवार्य इनपुट (`MISSING_REQUIRED_INPUT`), क्षेत्र (`AREA_REQUIRED`) और परियोजना गारंट जाँचे जाते हैं। अनुपलब्ध इनपुट `--input key=value` से दिए जाते हैं।

**निर्णय जर्नल।** कार्य सहेजते समय `route-log.jsonl` लिखा जाता है: समय, taskId, परियोजना, स्थिति, मोड, कारण, स्पष्टीकरण प्रकार, विश्वास। वाक्य का पाठ और रहस्य वहाँ नहीं जाते।

## स्वायत्त runtime: चरण, नीति और रहस्य

ये क्षमताएँ ModeSmith को ADE में बिना अपने Plan/Build, रहस्य और नीतियों के उपयोग करने देती हैं। गारंटियाँ उन क्रियाओं पर लागू होती हैं जो ModeSmith के MCP टूल्स से होकर गुज़रती हैं।

### Plan / Build चरण और वातावरण की जाँच

- पहले `node src/cli.mjs capabilities --root <प्रोजेक्ट>` चलाएँ: BB (thread, permissionMode, interactions, provider capabilities), OpenCode और vault की जाँच होती है। परिणाम — `owner` + `mode` मैट्रिक्स (`native` / `adapter` / `fallback` / `unavailable`)।
- यदि चरण BB/OpenCode द्वारा प्रबंधित है, तो `phase show` `external: true` और मालिक लौटाता है, `phase set` को `PHASE_MANAGED_EXTERNALLY` के साथ अस्वीकार किया जाता है; Plan/Build वातावरण के साधनों से बदले जाते हैं। बाहरी चरण `AGENT_MODES_PHASE=plan|build` से बताया जा सकता है; अज्ञात चरण पर ModeSmith डिफ़ॉल्ट रूप से fail-closed काम करता है। यदि वातावरण स्वयं Plan/Build की गारंटी देता है और प्रत्यायोजन चाहिए, तो `.agent/modes/policy.json` में `"phase": { "unknownExternal": "allow" }` सेट करें (डिफ़ॉल्ट `block`; स्पष्ट बाहरी `plan` सदैव अवरुद्ध रहता है)।
- अंतर्निहित fallback: चरण `.agent/modes/phase.json` में रहता है, डिफ़ॉल्ट `plan`; उपयोगकर्ता `phase set build` / `phase set plan` कमांड से बदलता है। चरण बदलने वाला MCP टूल नहीं है, और नीति द्वारा `.agent/modes/**` में लिखना वर्जित है।
- **Plan** में read-only टूल्स अनुमत हैं: `plan_task`, `get_task`, `list_tasks`, `search_skills`, `get_phase`, `get_capabilities`, `list_dir`, `read_file`, `search_files`, `list_methods`, `search_methods`, `get_method`, `methods_due`।
- **Build** में अतिरिक्त रूप से `route_task`, `advance_task`, `request_approval`, `transition_task`, `write_file`, `exec_command` उपलब्ध हैं। प्रत्येक परिवर्तनकारी कॉल के लिए वैध `routeId` और मोड के अधिकार फिर भी आवश्यक हैं।
- सीमा: यदि वातावरण वर्तमान चरण नहीं बताता (जैसे OpenCode बिना अवलोकन-योग्य संकेत), तो Build सत्र के लिए `AGENT_MODES_PHASE=build` सेट करें; स्पष्ट build के बिना परिवर्तनकारी MCP टूल्स अवरुद्ध रहते हैं, चाहे वातावरण ने परिवर्तन की अनुमति पहले ही दे दी हो।

### परियोजना नीति

अंतर्निहित नीति `.agent/modes/policy.json` फ़ाइल से पूरित होती है:

```json
{
  "read": { "allow": ["**"], "deny": ["**/.env", "**/*.key"] },
  "write": { "allow": ["**"], "deny": [".git/**", ".agent/modes/**", "**/.env"] },
  "exec": {
    "timeoutMs": 120000,
    "maxOutputBytes": 200000,
    "allow": ["*"],
    "deny": []
  },
  "secrets": { "allow": ["*"] }
}
```

- नीति पथों से पढ़ने-लिखने, `exec` कमांड और रहस्यों के नाम जाँचती है।
- `list_dir` और `search_files` उन फ़ाइलों को न दिखाते हैं न अनुक्रमित करते हैं जिन्हें पढ़ना वर्जित है।
- डिफ़ॉल्ट रूप से `.env`, कुंजियाँ और `.ssh` पढ़ना, तथा `.git/**` और `.agent/modes/**` में लिखना वर्जित है।

### टूल गेटवे और `exec_command`

- `write_file` के लिए Build, `routeId`, `write` अधिकार, policy allow, रूट के भीतर पथ और परियोजना द्वारा आवश्यक होने पर लेखन की approval आवश्यक है।
- `exec_command` केवल **`project.commands[commandId]` की नामित कमांड** चलाता है — एजेंट मनमाना shell स्ट्रिंग नहीं भेज सकता।
- आवश्यकताएँ: Build, `routeId`, `local-exec` अधिकार, policy allow। owner gate या `local-exec`/`test`/`build` approval वाली परियोजनाओं में `action: "local-exec"` और `scope: "<commandId>"` या `"*"` लेकर `approve` आवश्यक है।
- रहस्य `secrets: ["NAME"]` में दिए जाते हैं, vault से लिए जाते हैं और प्रक्रिया के वातावरण में रखे जाते हैं; आउटपुट और कार्य इतिहास में मान `***` से बदल दिए जाते हैं।
- `exec_command` कमांड host पर चलाता है; निष्पादन आइसोलेशन (कंटेनर/सैंडबॉक्स) ADE की ज़िम्मेदारी है।
- `exitCode`, `timedOut`, `stdout`, `stderr`, `truncated` लौटाए जाते हैं; `gateway_exec` घटना कार्य इतिहास में लिखी जाती है (रहस्यों के नाम, मान नहीं)।

### रहस्य

- OS keychain (`secret-tool` Linux/libsecret या `security` macOS) उपलब्ध हो तो रहस्य वहीं रहते हैं; backend `MODESMITH_SECRETS_BACKEND=keychain|vault`, keychain बंद करने के लिए `MODESMITH_KEYCHAIN_BACKEND=none`. Fallback vault: `~/.modesmith/vault.json` (`MODESMITH_VAULT_FILE`), AES-256-GCM, कुंजी `MODESMITH_VAULT_PASSPHRASE` से scrypt के ज़रिए।
- CLI: `node src/cli.mjs secrets init`, `secrets set NAME` (मान stdin से पढ़ा जाता है और प्रिंट नहीं होता), `secrets list` (केवल नाम), `secrets remove NAME`।
- रहस्य का मान पढ़ने वाला MCP टूल नहीं है: एजेंट केवल नामों से काम करता है, मान चाइल्ड प्रक्रिया में इंजेक्ट होता है।
- सीमा: OS keychain के बिना fallback vault मास्टर-फ़्रेज़ प्रक्रिया के वातावरण में रखता है; Windows पर fallback vault ही है; कड़ी सुरक्षा के लिए एजेंट के पास नेटिव shell के बिना MCP चलाना चाहिए।

## MCP, Plan/Build और क्रिया-गेटवे

- **चरण और Build:** `plan_task` डिस्क पर नहीं लिखता, कार्य नहीं बनाता और `routeId` नहीं देता; `route_task` और अन्य परिवर्तनकारी टूल केवल `build` चरण में उपलब्ध हैं (अन्यथा `BUILD_PHASE_REQUIRED`)। दूसरे मोड में संक्रमण पर `routeId` बदल जाता है और स्पष्टीकरण/अवरोध पर शून्य हो जाता है।
- **लेखन-गेटवे:** `write_file` के लिए Build, सक्रिय `routeId`, मोड का `write` अधिकार, policy allow, परियोजना रूट के भीतर पथ (बिना `..` और सिमलिंक) और परियोजना द्वारा आवश्यक होने पर लेखन approval आवश्यक है। त्रुटियाँ: `BUILD_PHASE_REQUIRED`, `ROUTE_REQUIRED`, `PERMISSION_DENIED`, `POLICY_DENIED`, `APPROVAL_REQUIRED`, `PATH_OUTSIDE_ROOT`।
- **कमांड-गेटवे:** `exec_command` केवल नामित `project.commands[commandId]` कमांड host पर चलाता है; Build, `routeId`, `local-exec` अधिकार, policy allow और owner gate पर `local-exec` approval आवश्यक है। vault रहस्य नाम से इंजेक्ट होकर आउटपुट में संपादित होते हैं।
- **परियोजना बाइंडिंग:** MCP संदर्भ बनते समय परियोजना तय कर लेता है; भिन्न मान वाले `project`/`proposal.project` `PROJECT_MISMATCH` के साथ अस्वीकार होते हैं, बाइंडिंग न हो तो `PROJECT_REQUIRED`। `write_file` अतिरिक्त रूप से जाँचता है कि कार्य बाइंड की गई परियोजना का ही है।
- **गारंटी की सीमा:** "एजेंट भूल नहीं सकता" उन क्रियाओं पर लागू है जो गेटवे से होकर गुज़रती हैं। ADE के नेटिव write/shell टूल्स बंद होने चाहिए या गेटवे से भी गुज़रने चाहिए। अभी गेटवे फ़ाइलें, पढ़ना और नामित कमांड कवर करता है; नेटवर्क, डिप्लॉय और मनमाना shell रोडमैप में हैं।

## बंडल स्किल कैटलॉग

`catalog/skills/` में 114 सत्यापित स्किल हैं: 53 अपने (34 `internal` और 19 MIT मार्केटिंग) और 61 बाहरी पिन किए मैनिफ़ेस्ट व लाइसेंस सहित; श्रेय `catalog/skills/README.md` में है। GitHub से मांग पर डाउनलोड अब नहीं है: कैटलॉग किसी भी परियोजना से ऑफ़लाइन `search_skills`/`list_skills`/`get_skill` से उपलब्ध है।

- `plan_task` और `route_task` `decision.skills` में मोड के bundled स्किल (`skillRefs`/`optionalSkillRefs`) और store (`skillsDir` / `~/.modesmith/skills`, `contextMatch: true`) से मेल खाते लोकल स्किल लौटाते हैं।
- bundled स्किल `bundled: true` से चिह्नित, read-only हैं और समान `id` वाली लोकल रिकॉर्ड से नहीं बदले जा सकते।
- `get_skill({ id, routeId })` मैनिफ़ेस्ट की अखंडता जाँचता है और लोडिंग दर्ज करता है; जब तक अनिवार्य स्किल लोड न हों `write_file`/`exec_command` `SKILL_NOT_LOADED` लौटाते हैं; `transition_task` लोड की गई सूची रीसेट करता है। `get_skill({ id, file })` मैनिफ़ेस्ट की फ़ाइलें (`references/*.md`) पढ़ता है।
- `skills sync opencode` डिफ़ॉल्ट रूप से न्यूनतम है (स्किल रूट के अनुसार `get_skill` से पढ़े जाते हैं); `--all` (`skills sync opencode --all`, `connect opencode` में `nativeSkills: "all"`, `install.mjs --all-skills`, `MODESMITH_NATIVE_SKILLS=all`) सत्यापित bundled और लोकल स्किल `~/.config/opencode/skills/modesmith/<id>/SKILL.md` में कॉपी करता है; `disconnect opencode` प्रबंधित डायरेक्टरी हटाता है।
- लोकल store और ऑफ़लाइन आदान-प्रदान: `skills list/search/verify` बिना नेटवर्क काम करते हैं; `skills export/import` verified स्किल bundle के रूप में मैनिफ़ेस्ट जाँच और पुनः स्कैन के साथ ले जाते हैं; HTTP सिंक्रोनाइज़ेशन हटा दिया गया (ADR 0001)।

## विधि पुस्तकालय और समीक्षा

`catalog/methods/` में **18 डोमेन**, **114 क्यूरेट की गई विधियाँ** और `catalog/authorities/sources.json` में **110 प्रामाणिक स्रोत और स्कूल** (लोग, संगठन, मानक) का पूरा नक्शा है। विधियों के पाठ स्रोतों के लिंक सहित स्वतंत्र पुनर्कथन हैं; ये पुस्तकों की प्रतियाँ नहीं हैं और लेखकों की स्वीकृति का दावा नहीं हैं।

```powershell
node src/cli.mjs methods domains
node src/cli.mjs methods list --domain security-privacy
node src/cli.mjs methods search --query "threat model"
node src/cli.mjs methods show threat-modeling
node src/cli.mjs methods due --now 2027-07-01
node src/cli.mjs methods review threat-modeling --note "स्रोत और चरण सत्यापित" --interval-days 180
```

प्रत्येक विधि में शामिल है: उद्देश्य, कब लागू करें और कब न करें, चरण, एंटीपैटर्न, गुणवत्ता मानदंड, `authorityIds`, जोखिम, स्थिति और समीक्षा तिथियाँ (`addedAt`, `reviewedAt`, `reviewDueAt`, `reviewedBy`, `notes` इतिहास)। `methods due` विलंबित समीक्षाएँ दिखाता है; `methods review` जाँच तिथि, अगली तिथि और स्थिति अपडेट करता है। MCP टूल्स `list_methods`, `search_methods`, `get_method`, `methods_due` Plan और Build में read-only उपलब्ध हैं।

मोड `methodRefs` के ज़रिए विधियों से जुड़े हैं: `plan`, `route`, `task advance`, `transition` और कार्य की निरंतरता `decision.methods` / `methods` लौटाते हैं — वर्तमान चरण के लिए चरणों, एंटीपैटर्न और गुणवत्ता मानदंडों का संक्षिप्त सेट। `validate` जाँचता है कि मोड के सभी संदर्भ मौजूदा विधियों की ओर इशारा करते हैं। विधि का पूरा कार्ड `get_method` या `methods show` से मिलता है।

स्थितियाँ: `active`, `stale`, `deprecated`, `draft`। प्रारंभिक क्यूरेशन `reviewedBy: "baseline-curation-v0.5"` से चिह्नित है। उच्च-जोखिम विधियाँ (`risk: "high"`, जिनमें चिकित्सा, विधि, वित्त, इंजीनियरिंग, सुरक्षा शामिल हैं) बिना विशेषज्ञ समीक्षा के `draft` में जाती हैं: `validate` `reviewedBy: "owner-review"`/`expert-review*` के बिना `active` अस्वीकार करता है, `methods due` `policyViolations` और exit 1 लौटाता है, और मार्ग `status`/`warning` दिखाता है। विशेषज्ञ समीक्षा — `methods review <id> --note "..." --status active` (देखें `catalog/methods/README.md`).

## क्लासिफायर का Eval

- `eval/cases.json` — 310 अंकित वाक्यांश (प्रारंभिक सिंथेटिक सेट; वास्तविक अनुरोधों से बढ़ाना आवश्यक)।
- `npm run eval` — आदर्श कार्डों पर राउटर के निर्णय जाँचता है, जिसमें स्पष्टीकरण के बाद के उत्तर भी शामिल हैं।
- `npm run eval:value` — ModeSmith कॉन्टूर बनाम सीधी क्रिया का प्रयोगशाला माइक्रो-बेंचमार्क (समय, टोकन, स्पष्टीकरण, evidence, audit); रिपोर्ट और फ़ील्ड-मापन प्रोटोकॉल — [docs/value-report.md](docs/value-report.md), क्लिन निर्णय — [ADR 0002](docs/adr/0002-value-wedge-and-scope.md)।
- `npm run eval:classifier -- --predictions predictions.json` — मॉडल द्वारा वाक्यांशों के लिए बनाए गए कार्डों का मूल्यांकन: `action`/`object`/`area`, निर्णयों की सटीकता, `unsafeAutoProceed`, `overClarification`, छूटे हुए पूर्वानुमान।
- फ़ाइल प्रारूप: `{ "predictions": { "<case-id>": { "action": "...", "object": "...", "confidence": 0.9, ... } } }` या सरणी `[{ "id": "...", "proposal": {...} }]`।
- `catalog/routing/classifier-guide.md` — उदाहरण, प्रति-उदाहरण और विश्वास का अंशांकन।

## पर्यावरण चर

- `AGENT_MODES_HOME` — पुस्तकालय का रूट;
- `AGENT_MODES_PROJECT` — परियोजना id;
- `AGENT_MODES_TASKS_DIR` — स्थिति निर्देशिका;
- `AGENT_MODES_SKILLS_DIR` — स्थानीय स्किल store निर्देशिका;
- `MODESMITH_VAULT_FILE` — एन्क्रिप्टेड vault का पथ (डिफ़ॉल्ट `~/.modesmith/vault.json`);
- `MODESMITH_VAULT_PASSPHRASE` — vault मास्टर-फ़्रेज़ (न्यूनतम 8 अक्षर);
- `MODESMITH_SECRETS_BACKEND` — `auto` (OS keychain यदि उपलब्ध), `keychain` या `vault`;
- `MODESMITH_KEYCHAIN_BACKEND` — `auto`/`macos`/`secret-tool`/`none`.

## रिपॉज़िटरी संरचना

```text
ROUTER.md                     एजेंट के लिए प्रोटोकॉल
catalog/routing/              vocabulary, matrix, policy, elicitation, transitions, classifier-guide
catalog/flows/<id>/           flow.json + FLOW.md + templates (21 फ़्लो)
catalog/rulesets/<id>/        ruleset.json + RULESET.md (18 संस्करणित नियम-सेट)
src/
  cli.mjs                     CLI
  registry.mjs                रजिस्ट्री सत्यापन, detectProject, doctor, init-project
  router.mjs                  शुद्ध रूटिंग लॉजिक
  evidence.mjs                evidence की जाँच और सामान्यीकरण
  gateway.mjs                 routeId, requireActiveRoute, write_file गेटवे + policy check
  capabilities.mjs            वातावरण क्षमताओं की जाँच (BB/OpenCode) और native/adapter/fallback मैट्रिक्स
  phase.mjs                   Plan/Build: बाहरी मालिक या fallback phase.json
  policy.mjs                  पथ, कमांड और रहस्य की नीति
  exec.mjs                    host पर नामित कमांड चलाना, रहस्य संपादन
  secrets.mjs                 OS keychain (secret-tool/security) + प्रयोगात्मक AES-256-GCM vault (ADR 0001)
  skills.mjs                  बंडल स्किल कैटलॉग, खोज, अखंडता, सिंक
  mcp.mjs                     MCP JSON-RPC (stdio) और टूल्स: plan/route/tools/exec/secrets
  tasks.mjs                   स्थिति, planTask, चरण, संक्रमण, approvals, route-log
  methods.mjs                 विधि पुस्तकालय, खोज, समीक्षा रिपोर्ट, review
  util.mjs                    त्रुटियाँ और उपयोगिताएँ
catalog/
  methods/taxonomy.json       18 डोमेन का नक्शा
  methods/<domain>/pack.json  डोमेन की विधियाँ (कुल 114)
  authorities/sources.json    110 प्रामाणिक स्रोतों और स्कूलों की रजिस्ट्री
  modes/<id>/                 mode.json + MODE.md (57 मोड)
  packs/<id>/                 pack.json + PACK.md (19 पैक)
  projects/demo-*.json        उदाहरण और टेस्ट के लिए सिंथेटिक डेमो-प्रोफ़ाइल
tests/*.test.mjs           प्रोफ़ाइल unit/CLI टेस्ट (routing, onboarding, ops, catalog, mcp-stdio, engineering)
eval/cases.json               अंकित वाक्यांश और आदर्श निर्णय
eval/run.mjs                  राउटर निर्णयों का eval
eval/classifier.mjs           predictions पर क्लासिफायर का eval
docs/                         आर्किटेक्चर, मोड जोड़ना, एकीकरण, MCP/गेटवे/स्किल्स
```

## जाँचें

- `npm test` - पूरा टेस्ट सूट: मैट्रिक्स, विश्वास और जोखिम, स्पष्टीकरण और राउंड सीमा, क्षेत्र, अनिवार्य इनपुट, परियोजना गारंट, स्थिति, संरचित evidence, संक्रमण और grant-जर्नल, detectProject/init-project, doctor, क्लासिफायर eval, CLI, Plan/routeId, लेखन गेटवे और policy, परियोजना बाइंडिंग और AGENT_MODES_PROFILE, MCP JSON-RPC (stdio), state v1→v2 माइग्रेशन, task cancel, write_file backup/rollback, route-log रोटेशन, चरण/policy और बाहरी चरण, capability detection और BB-अडैप्टर, मार्ग fuzz, रहस्य vault, host-runner और MCP `exec_command`, बंडल स्किल कैटलॉग, route --explain, audit insights, eval calibration, catalog audit, विधि पुस्तकालय और समीक्षा।
- `npm run eval` — 310 परिदृश्य (314 जाँचें); `unsafeAutoProceed` और `overClarification` शून्य होने चाहिए।
- `node src/cli.mjs validate` — रजिस्ट्री की अखंडता।
- `node src/cli.mjs doctor [--root <path>] [--project <id>] [--client <claude|cursor|codex|opencode>]` — वातावरण जाँच: OS/Node, लाइब्रेरी, प्रोजेक्ट, चरण, ADE क्षमताएँ और MCP क्लाइंट; चेतावनियाँ बताती हैं कि क्या सेट नहीं है और सुधार की कमांड देती हैं। समर्थन मैट्रिक्स — [docs/support-matrix.md](docs/support-matrix.md)।
- `npm run check` — validate + test + eval + `check:cjs`।
- `npm run lint` — JS सिंटैक्स (`node --check`), JSON, ट्रेलिंग स्पेस/टैब/लाइन एंडिंग/कॉन्फ़्लिक्ट मार्कर; `npm run format:check` / `npm run format` — बिना निर्भरता जाँच/फ़ॉर्मेट (`scripts/format.mjs`); `npm run coverage` — Node.js अंतर्निहित test coverage।
- `node src/cli.mjs validate` mode/profile/policy/proposal/flow/ruleset के JSON Schema (`catalog/schemas/*.schema.json`) जाँचता है और `schemas` प्रिंट करता है।
- `npm run typecheck` — BB प्लगइन का TypeScript जाँच (पहले `npm --prefix integrations/bb-plugin ci --ignore-scripts`); `npm run release:check` — root zero-deps, workflow sync, runtime pin, BB प्लगइन manifest और (`bb` उपलब्ध हो तो) build/publish-check।

## लक्ष्य आर्किटेक्चर और रोडमैप

नीचे की रोडमैप चर्चा 2026-12-23 का ऐतिहासिक स्नैपशॉट है (देखें [docs/release-review.md](docs/release-review.md)) और वर्तमान 0.17.3 व्यवहार का वर्णन नहीं करती। वर्तमान स्थिति — [CHANGELOG.md](CHANGELOG.md) और [docs/support-matrix.md](docs/support-matrix.md) में।

### 1. पोर्टेबल सॉफ़्टवेयर और स्वतः खोज

लक्ष्य: सॉफ़्टवेयर कहीं भी रह सकता है, और एजेंट उसे एक पतले एंकर से ढूँढ लेता है।

- **Bootstrap-इंस्टॉलर/लॉन्चर**: PATH में स्थायी पतली कमांड `modesmith` या MCP कनेक्शन; पुस्तकालय स्वयं किसी भी निर्देशिका में।
- **इंस्टॉलेशन रजिस्ट्री** (`~/.modesmith/...`): लॉन्चर जानता है कि सक्रिय संस्करण कहाँ है और संस्करण बदल/पिन कर सकता है।
- **परियोजना द्वारा खोज**: मार्कर `.agent/modes/project.json` निरपेक्ष पथ के बजाय उपनाम/संस्करण रखता है; परियोजना पोर्टेबल बनी रहती है।
- **`locate`/`status` कमांड**: दिखाएँ कि वास्तव में कौन-सा इंस्टॉलेशन, पुस्तकालय, परियोजना, प्रोफ़ाइल और कॉन्फ़िगरेशन उपयोग में है।
- **विश्वास जाँच**: पथ से मिला सॉफ़्टवेयर चलाने से पहले मैनिफ़ेस्ट/संस्करण/स्रोत के अनुसार जाँचा जाए।

### 2. एजेंट-आधारित प्रारंभिक सेटअप और पुनः कॉन्फ़िगरेशन

लक्ष्य: उपयोगकर्ता कॉन्फ़िग हाथ से संपादित न करे; एजेंट संवाद से सेटअप कराए, पर परिवर्तन निर्धारक इंजन ही लागू करे।

- **Setup plan**: एजेंट इरादा इकट्ठा करता है, संरचित योजना (पुस्तकालय पथ, परियोजना प्रोफ़ाइल, स्थिति निर्देशिका, स्किल कैटलॉग, MCP कनेक्शन) प्रस्तावित करता है, दिखाता है और पुष्टि के बाद लागू करता है।
- **Idempotent apply**: `--dry-run`, बैकअप, रोलबैक, लागू करने के बाद जाँच।
- **निरंतर पुनः कॉन्फ़िगरेशन**: एजेंट नए क्षेत्र/कमांड/शब्द देखता है, प्रोफ़ाइल या शब्दकोश का पैच प्रस्तावित करता है, diff दिखाता है; बिना बताए स्वयं सुधार नहीं।
- **Setup-जाँच**: `plan_task`/`list_tasks`/`get_task` के ज़रिए read-only smoke; `route_task` केवल अस्थायी परियोजना और अलग अस्थायी कार्य निर्देशिका पर चलता है और बाद में सफाई होती है, ताकि कार्यशील परियोजना में परीक्षण कार्य और `route-log.jsonl` न छूटें।

### 3. स्तरित कॉन्फ़िगरेशन

क्षेत्रों का क्रम: **सत्र → वातावरण → परियोजना → उपयोगकर्ता → सर्वर**।

| क्षेत्र | क्या तय करता है | उदाहरण |
|---|---|---|
| सत्र | एकबारगी ओवरराइड | अस्थायी परियोजना/क्षेत्र, Plan/Build |
| वातावरण | विशिष्ट कार्यशील वातावरण | बाइंड की गई परियोजना, स्थिति निर्देशिका, offline कैश, MCP URL |
| परियोजना | परियोजना के नियम | प्रोफ़ाइल, क्षेत्र, कमांड, गारंट, owner gate, पुस्तकालय संस्करण |
| उपयोगकर्ता | व्यक्तिगत पसंद | भाषा, स्थिति का विस्तार, स्थानीय स्किल store निर्देशिका |
| सर्वर | साझा नीतियाँ और कैटलॉग | साझा नियम, ऑडिट, retention |

नियम: **पसंद** निकटतर स्तर से ओवरराइड होती हैं, **नीतियाँ और प्रतिबंध** अधिक कड़े/ऊँचे स्तर से; उपयोगकर्ता और सत्र सर्वर या परियोजना का प्रतिबंध कमज़ोर नहीं कर सकते। `status` प्रभावी मान और प्रत्येक पैरामीटर का स्रोत दिखाता है।

### 4. उपयोगकर्ता के लिए सुविधाजनक इंटरफ़ेस

- CLI की जगह चैट: एजेंट स्वयं टूल्स बुलाता है, उपयोगकर्ता कार्य सामान्य शब्दों में लिखता है।
- छोटी स्थिति पंक्ति: परियोजना, मोड, चरण, जाँचें।
- स्पष्टीकरण — 2–4 स्पष्ट विकल्पों वाला एक प्रश्न, बिना आंतरिक नामों के।
- स्वीकृतियाँ — परिणामों के स्पष्ट विवरण वाले कार्ड; approvals जर्नल स्वतः रखा जाता है।
- उपयोगकर्ता के लिए JSON कोड के बजाय अगले कदम सहित समझने योग्य त्रुटियाँ।

### 5. सर्वर, ऑफ़लाइन और सिंक्रोनाइज़ेशन

- स्थानीय मोड मुख्य है: stdio MCP/CLI, फ़ाइलें/SQLite, बंडल स्किल कैटलॉग।
- सर्वर वैकल्पिक है: सत्यापित skills का साझा कैटलॉग, टीम नीतियाँ, ऑडिट, approvals सिंक्रोनाइज़ेशन, केंद्रीकृत MCP।
- ऑफ़लाइन: बंडल स्किल और नीति कैश काम करते हैं; लोकल स्किल bundle (`skills export/import`) से साझा होते हैं।

### 6. गेटवे और संयोजन का विस्तार

- गेटवे अभी प्रोफ़ाइल की नामित कमांड के लिए `write_file` और `exec_command` कवर करता है; बाकी `routeId + permission + approval` सिद्धांत को नेटवर्क, डिप्लॉय, प्रकाशन और उत्पादन डेटा तक फैलाना है।
- ADE में सख़्त मोड: नेटिव परिवर्तनकारी टूल्स बंद या गेटवे से प्रॉक्सी।
- पूर्ण-चक्र रेसिपी: मोड संयोजन (`webapp-fullcycle`: discovery → feature-delivery → security-review → release-gate; `content-from-books`; `security-audit-and-fix`)।
- दोहराए जाने वाले अनुरोधों के अनुसार नए परमाणु मोड: उदाहरण के लिए `refactor`, `dependency-upgrade`।
- Eval विस्तार: परियोजना इतिहास से 50–100+ वास्तविक वाक्यांश, shadow रन, `route-log` से मीट्रिक।

### 7. स्थिति और लोकल स्किल की विश्वसनीयता

- समानांतर कॉल पर लॉक, स्थिति संस्करणों का माइग्रेशन, पूर्ण कार्यों का आर्काइव और retention।
- रहस्य `exec_command` के आउटपुट में पहले से संपादित होते हैं और इतिहास में नहीं जाते; OS keychain अडैप्टर (`secret-tool`/`security`, fallback vault) जोड़ा गया; evidence/कार्यों में रहस्यों की जाँच शेष है।
- लोकल स्किल: मैनिफ़ेस्ट अखंडता जाँच, ऑफ़लाइन bundle आदान-प्रदान और OpenCode नेटिव सिंक।

## वर्तमान सीमाएँ

- **विधि पुस्तकालय प्रारंभिक क्यूरेशन है**, विशेषज्ञ प्रमाणन नहीं: 18 डोमेन, 114 विधियाँ, 110 स्रोत; उच्च-जोखिम डोमेन को अतिरिक्त विशेषज्ञ पुष्टि चाहिए, समीक्षाएँ मैन्युअली (`methods review`/`due`)।
- **सार्वजनिक रिपॉज़िटरी में केवल demo प्रोफ़ाइल**: वास्तविक परियोजनाएँ प्रोफ़ाइल स्थानीय रखती हैं (`.agent/modes/profile.json`); दूसरों की रिपॉज़िटरी में लिखने के लिए मालिक की अनुमति चाहिए।
- **Approvals**: एजेंट `request_approval` से pending बनाता है, उपयोगकर्ता CLI में `approve --task <id> --request <req-id> ...` या BB पैनल/OpenCode मेनू के बटनों से पुष्टि करता है। strict के बिना एजेंट को native shell मिलने पर approvals गारंटी लागू नहीं होती।
- **गेटवे** केवल `write_file`, read-only फ़ाइल टूल्स और प्रोफ़ाइल की नामित कमांड के लिए `exec_command` कवर करता है; नेटवर्क, डिप्लॉय, प्रकाशन, प्रोड डेटा और ADE के नेटिव टूल्स नियंत्रित नहीं होते।
- **कमांड**: `exec_command` host पर बिना कंटेनर आइसोलेशन के चलता है; Docker-सैंडबॉक्स हटा दिया गया और आइसोलेशन ADE देता है। Vault/keychain सीक्रेट ≥4 अक्षर evidence/note/approvals/`write_file` में जाँचे जाते हैं; `secret-tool`/`security` उपलब्ध होने पर OS keychain उपयोग होता है, Windows पर प्रयोगात्मक fallback vault रहता है।
- **स्किल कैटलॉग** पूरा बंडल है (114 स्किल, मैनिफ़ेस्ट और लाइसेंस); GitHub से मांग पर डाउनलोड अब नहीं है। 61 बाहरी स्किल commit SHA पर फ़्रीज़ हैं, ऑटो-अपडेट नहीं; लाइसेंस का स्पष्ट `licenseStatus` (MIT/Apache-2.0/internal — `allowed`, `NOASSERTION` `doc-coauthoring` — `unverified`), provenance और कैटलॉग बजट (12 MiB, वर्तमान ~10.2 MiB; ऑफ़लाइन के लिए फ़ॉन्ट और XSD रखे गए) [catalog/skills/README.md](catalog/skills/README.md) में दर्ज हैं। लोकल store मैनुअल/ऑफ़लाइन स्किल के लिए है।
- **Eval**: 310 परिदृश्य (314 जाँचें), भाग टेम्पलेट-आधारित; वास्तविक उपयोगकर्ता वाक्यांश, थ्रेशहोल्ड कैलिब्रेशन और `security-fix` जैसे अंतरालों की रक्षा चाहिए।
- **प्लगइन**: BB git/path से (`bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith`), OpenCode `integrations/opencode-plugin/install.mjs` से; runtime bootstrap प्रकाशित टैग `bb-plugin/v1.0.0` (2026-12-24) पर पिन है और पहले रन में git/नेटवर्क चाहिए। CD/ऑटो-पब्लिश नहीं है: टैग, संस्करण और `bb plugin publish` हरे CI और `npm run release:guard` के बाद मालिक द्वारा मैनुअल हैं। OpenCode Psychoscript प्लगइन 2.6.5 पर जाँचा गया है (GUI contract 1.22; Desktop पिल, सर्वर/वेब प्लगइन सूची और `/api/plugin` में `server: true`, TUI में `/modesmith`; self-update manifest, exports और CommonJS/ESM syntax जाँचता है, temp फ़ाइलों से rollback सहित बदलता है; OpenCode 2.6.5 legacy `.cjs` समर्थित नहीं करता); BB marketplace: `bb-plugin` topic और `bb-plugin/v1.0.0` टैग प्रकाशित हैं (`bb plugin publish --check` — `tagPushed: true`; crawler ~30 मिनट में लिस्टिंग लाता है; पिछले crawl ने `0.1.20` देखा था); CI/CD स्थिति — [docs/ci-cd-audit-2026-12-24.md](docs/ci-cd-audit-2026-12-24.md)।
- **1.0 अनुबंध**: 23 MCP टूल और उनके JSON स्कीमा (`tests/fixtures/contracts/mcp-tools.v1.json`), CLI JSON की शीर्ष-स्तरीय कुंजियाँ, `opencode-state` (`schemaVersion: 1`), `plugin.toml` (OpenCode 2.6.5 के लिए contract 1.22) और 0.17.x माइग्रेशन सहित कार्य स्थिति v2 फ़्रीज़ हैं; fallback secrets vault (जब OS keychain न हो), OpenCode GUI भाग और शोध eval प्रयोगात्मक रहते हैं — निर्णय [ADR 0003](docs/adr/0003-1.0-contracts-and-scope.md) में।
- **शेष**: CI में plugin e2e (live scheduled)। लागू: `MODESMITH_ROUTE_LOG_MAX_BYTES`/`MODESMITH_ROUTE_LOG_MAX_ENTRIES` पर route-log का `archive/` में स्वचालित रोटेशन और `MODESMITH_ROUTE_LOG_ARCHIVE_MAX_AGE_DAYS` (180) / `MODESMITH_ROUTE_LOG_ARCHIVE_KEEP` (50) पर archive retention, कार्य रद्दीकरण (`task cancel`) और `write_file` रोलबैक (`rollback`), auto-profile bootstrap (`AGENT_MODES_AUTO_PROFILE` / `autoProfile`), स्तरित प्राथमिकताएँ (`preferences show`), `setup plan/apply`, `audit archive`, OpenCode/BB में approval UI (BB पैनल `.agent/modes` वाले सभी प्रोजेक्ट/workspace/worktree खुद ढूँढता है और pending को प्रोजेक्ट/पथ के अनुसार समूहित करता है)। पूरी रिपोर्ट: [docs/release-review.md](docs/release-review.md)।
