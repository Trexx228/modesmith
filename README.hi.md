[Русский](README.ru.md) | [English](README.md) | [हिन्दी](README.hi.md) | [中文](README.zh.md)

# ModeSmith

> [!NOTE]
> यह पृष्ठ नए README की पहली स्क्रीन और इंस्टॉलेशन निर्देशों के अनुसार अद्यतित है। पूरा संदर्भ अंग्रेज़ी में [docs/reference.md](docs/reference.md) और रूसी मानक [README.ru.md](README.ru.md) में उपलब्ध है। हिंदी अनुवाद के पूर्ण समन्वयन और समीक्षा के लिए [issue #12](https://github.com/Trexx228/modesmith/issues/12) देखें।

**कोडिंग एजेंट के लिए निर्धारक रूटिंग + अनिवार्य evidence, स्वीकृतियाँ और हैश-चेन ऑडिट।**

ModeSmith, Claude Code, OpenCode, BB, Cursor, Codex और किसी भी अन्य MCP-सक्षम एजेंट वातावरण में एक निर्धारक नियंत्रण परत जोड़ता है। एजेंट अनुरोध समझता है; ModeSmith रजिस्ट्री से मोड, चरण, प्रोजेक्ट क्षेत्र, गुणवत्ता पैक, स्किल और विधियाँ चुनता है और फिर stdio MCP गेटवे के माध्यम से Plan/Build चरण, प्रोजेक्ट गार्ड, स्वीकृतियाँ और evidence लागू करता है।

- **निर्धारक रूटिंग:** action + object, confidence, risk, क्षेत्र, आवश्यक इनपुट और प्रोजेक्ट गार्ड मिलकर मोड और चरण तय करते हैं, न कि प्रॉम्प्ट की शब्दावली।
- **नियंत्रित निष्पादन:** `write_file`, नामित `exec_command`/`deploy_command`/`publish_command` और `network_request` के लिए route, अनुमतियाँ, policy allow, containment और आवश्यकता पर स्वीकृति ज़रूरी हैं; कंटेनर आइसोलेशन डिफ़ॉल्ट रूप से `exec.isolation: auto` है (Docker/Podman उपलब्ध हो तो कंटेनर, अन्यथा चेतावनी के साथ होस्ट)।
- **अनिवार्य evidence और स्वीकृतियाँ:** संरचित evidence और एक बार के grants उस अंतर को बंद करते हैं जहाँ एजेंट प्रमाण छोड़ सकता है; स्वीकृत evidence के बिना चरण आगे नहीं बढ़ता।
- **हैश-चेन ऑडिट:** रूट निर्णय, गेटवे क्रियाएँ, स्वीकृतियाँ और evidence घटनाएँ सत्यापन के लिए दर्ज होती हैं।
- **पोर्टेबल और निजी:** प्रोजेक्ट प्रोफ़ाइल स्थानीय रूप से `.agent/modes/profile.json` में रहती हैं; सार्वजनिक रिपॉज़िटरी में केवल सिंथेटिक डेमो प्रोफ़ाइल हैं।
- **शून्य runtime निर्भरता:** Node.js 22+ और केवल stdio MCP (कोई HTTP ट्रांसपोर्ट नहीं)।

![ModeSmith डेमो: route_task -> नीति गेटवे -> स्वीकृति -> evidence -> ऑडिट](docs/assets/demo.gif)

*नियंत्रित कार्यप्रवाह का छोटा सिंथेटिक वॉकथ्रू (उदाहरण, बेंचमार्क नहीं)। `npm run eval:value` लैब-प्रॉक्सी जाँच (5 प्रतिनिधि परिदृश्य, फ़ील्ड बेंचमार्क नहीं):*

| जाँच | ModeSmith के बिना | ModeSmith के साथ |
|---|---:|---:|
| Unsafe auto-proceed (अस्पष्ट कार्य) | 1 | 0 |
| Evidence लागू | 0/4 | 4/4 |
| हैश-चेन ऑडिट | — | 4/4 ठीक |

चयनात्मक रूटिंग पूरे 48K कैटलॉग की तुलना में ~1.1K tokens प्रासंगिक मार्गदर्शन लौटाती है (इस lab proxy में baseline 48,421 tokens बनाम ModeSmith का 1,144.4 tokens निर्णय-संदर्भ; **यह वास्तविक दुनिया की token बचत नहीं है**)। फ़ील्ड सत्यापन जारी है — ऐतिहासिक वास्तविक सत्रों की सीमाएँ, स्क्रिप्टेड रन और 1.2.0 की पहली live जाँच [docs/value-report.md](docs/value-report.md) §5–8 में देखें।

## एक कमांड में इंस्टॉल करें

**BB:**

```powershell
bb plugin install git:https://github.com/Trexx228/modesmith.git --plugin modesmith
```

**Claude Code (नेटिव प्लगइन मार्केटप्लेस):**

```powershell
claude plugin marketplace add Trexx228/modesmith; claude plugin install modesmith@modesmith
```

**OpenCode** (PowerShell; macOS/Linux पर `curl -fsSL https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -o install-modesmith.mjs && node install-modesmith.mjs && opencode reload` चलाएँ):

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/Trexx228/modesmith/main/integrations/opencode-plugin/install.mjs -OutFile install-modesmith.mjs; node install-modesmith.mjs; opencode reload
```

OpenCode 2.6.5 (Psychoscript GUI contract 1.22), Node.js 22+, `git` और पहली बार इंस्टॉल पर GitHub एक्सेस आवश्यक हैं। Desktop का composer pill स्थानीय रूप से चलता है; सर्वर का web संस्करण बाहरी GUI प्लगइन नहीं चलाता और ModeSmith को `/api/plugin` के माध्यम से सर्वर प्लगइन के रूप में दिखाता है (विवरण: [docs/reference.md](docs/reference.md#installing-plugins-user-guide))।

**कोई भी MCP-सक्षम ADE** (Claude Code, Cursor, Codex, Windsurf, Gemini, VS Code, सामान्य JSON/TOML):

```powershell
git clone https://github.com/Trexx228/modesmith.git; node modesmith/integrations/universal-plugin/install.mjs --client auto
```

पहले से मौजूद checkout से: `node integrations/universal-plugin/install.mjs --client auto`.

## यह कैसे काम करता है

1. एजेंट सख्त route कार्ड भरता है (`action`, `object`, `confidence`, `scope`, `inputs`, `alternatives`)।
2. ModeSmith रजिस्ट्री और प्रोजेक्ट गार्ड के अनुसार उसे जाँचता है और मोड, चरण, दस्तावेज़, गुणवत्ता पैक, स्किल तथा विधियाँ लौटाता है।
3. Plan में टूल केवल पढ़ने के लिए होते हैं; Build में एजेंट को `routeId` मिलता है और बदलाव करने वाले सभी टूल policy गेटवे से गुजरते हैं।
4. बदलाव से पहले आवश्यक route स्किल लोड होने चाहिए, और चरण आगे बढ़ाने से पहले संरचित evidence तथा स्वीकृतियाँ आवश्यक हैं।

समर्थित प्रवेश बिंदु: BB प्लगइन, OpenCode प्लगइन (Desktop pill, सर्वर प्लगइन, TUI `/modesmith`), यूनिवर्सल MCP प्लगइन, `connect claude|cursor|codex|generic`, और सीधा CLI या stdio MCP उपयोग। पूरा संदर्भ [docs/reference.md](docs/reference.md) में है।

## मुख्य क्षमताएँ

- **मोड और गुणवत्ता पैक:** सॉफ़्टवेयर, डेटा, सामग्री, कार्यालय, इंजीनियरिंग, वित्त, कानून, स्वास्थ्य, मार्केटिंग, शिक्षा और प्रकाशन जैसे क्षेत्रों के लिए रूटिंग; हर मोड चरण, जोखिम, क्षेत्र नीति, अनुमतियाँ और evidence तय करता है।
- **प्रोजेक्ट गार्ड और स्थिति:** `DEMO-N` जैसे इनपुट गार्ड, `scope_check`, `content_validation`, `release_gate_checks` और संरचित evidence (`command`, `file`, `url`, `text`)।
- **Plan/Build और नीति:** BB/OpenCode की मूल क्षमताओं का पता लगाना; fallback चरण फ़ाइल `.agent/modes/phase.json`; `.agent/modes/policy.json` पढ़ने/लिखने के पथ, कमांड और रहस्य नियंत्रित करती है।
- **रहस्य और गेटवे:** OS keychain (`secret-tool`/`security`) और पहली बार उपयोग पर चेतावनी देने वाला प्रयोगात्मक AES-256-GCM fallback vault; `exec_command`/`deploy_command`/`publish_command` केवल प्रोजेक्ट प्रोफ़ाइल की नामित कमांड चलाते हैं, `args` को शेल-क्वोट करते हैं, रहस्य मान छिपाते हैं और `deploy`/`publish` के लिए एक-बार की स्वीकृति अनिवार्य है।
- **बंडल स्किल और विधियाँ:** ऑफ़लाइन स्किल कैटलॉग, मांग पर `get_skill` पढ़ना, विधि पुस्तकालय और समीक्षा जाँच; MCP केवल stdio है और मांग पर GitHub से स्किल नहीं खींचता।
- **प्लगइन और अपडेट:** BB एडाप्टर, OpenCode Psychoscript प्लगइन (Desktop pill, server भाग, TUI `/modesmith`) और यूनिवर्सल क्रॉस-प्लेटफ़ॉर्म प्लगइन।

## स्रोत से त्वरित जाँच

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check
```

## दस्तावेज़

- [docs/reference.md](docs/reference.md) — पूरा अंग्रेज़ी संदर्भ: इंस्टॉलेशन विवरण, CLI, MCP टूल, मोड, गुणवत्ता पैक, प्रोजेक्ट प्रोफ़ाइल, स्थिति और evidence, स्टैंडअलोन runtime, बंडल स्किल, विधियाँ, eval, पर्यावरण चर, रिपॉज़िटरी संरचना, जाँचें, रोडमैप और वर्तमान सीमाएँ।
- [ROUTER.md](ROUTER.md) — एजेंट के लिए रूटिंग प्रोटोकॉल।
- [docs/architecture.md](docs/architecture.md) — आर्किटेक्चर और निर्णय।
- [docs/integration.md](docs/integration.md) — वास्तविक प्रोजेक्ट से कनेक्ट करना।
- [docs/mcp-gateway-skills.md](docs/mcp-gateway-skills.md) — MCP गेटवे, नीति और स्किल कैटलॉग।
- [docs/adding-a-mode.md](docs/adding-a-mode.md) — नया मोड जोड़ना।
- [docs/support-matrix.md](docs/support-matrix.md) — OS और ADE समर्थन मैट्रिक्स।
- [docs/release-notes-1.3.0.md](docs/release-notes-1.3.0.md) — रिलीज़ नोट्स; [CHANGELOG.md](CHANGELOG.md) — परिवर्तन इतिहास।
- [SECURITY.md](SECURITY.md) और [THREAT-MODEL.md](THREAT-MODEL.md) — सुरक्षा नीति और ख़तरा मॉडल।
- [CONTRIBUTING.md](CONTRIBUTING.md) — योगदान नियम।

## स्थिति

वर्तमान रिलीज़ ModeSmith 1.3.0 है; CI Ubuntu और Windows पर Node 22/24/26, `plugin` smoke job, `plugin-e2e` (OpenCode, universal/Claude/BB प्लगइन इंस्टॉल और MCP handshake) तथा `container-e2e` (live Docker आइसोलेशन परिदृश्य) चलाता है। रिलीज़ नोट्स [docs/release-notes-1.3.0.md](docs/release-notes-1.3.0.md) में हैं; ज्ञात सीमाएँ और रोडमैप [docs/reference.md](docs/reference.md#current-limitations) में हैं।
