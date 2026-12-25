/**
 * Justice King v2.0 — Static Grammar Data Tables (core/grammarData.js)
 *
 * Memisahkan tabel data statis (APP_MAP, APP_ALIASES, WA_CONTACT_ALIASES) dari parser `core/grammar.js`
 * agar parser tetap ringkas dan mudah dipelihara.
 */
'use strict';

const APP_MAP = {
  youtube: {
    key: 'youtube',
    label: 'YouTube',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost', 'www.youtube.com'],
    titleKeywords: ['youtube'],
    launchTarget: 'shell:AppsFolder\\www.youtube.com-54E21B02_pd8mbgmqs65xy!App',
    fallbackUrl: null
  },
  whatsapp: {
    key: 'whatsapp',
    label: 'WhatsApp',
    processNames: ['WhatsApp', 'WhatsApp.Root'],
    titleKeywords: ['whatsapp'],
    launchTarget: 'shell:AppsFolder\\5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App',
    fallbackUrl: 'https://web.whatsapp.com'
  },
  antigravity: {
    key: 'antigravity',
    label: 'Antigravity',
    processNames: ['Antigravity', 'Code'],
    titleKeywords: ['antigravity'],
    launchTarget: 'antigravity://'
  },
  terminal: {
    key: 'terminal',
    label: 'Windows Terminal',
    processNames: ['WindowsTerminal', 'powershell', 'pwsh', 'cmd'],
    titleKeywords: ['terminal', 'powershell', 'command prompt'],
    launchTarget: 'wt.exe',
    fallbackTarget: 'powershell.exe'
  },
  powershell: {
    key: 'powershell',
    label: 'PowerShell',
    processNames: ['powershell', 'pwsh', 'WindowsTerminal'],
    titleKeywords: ['powershell'],
    launchTarget: 'powershell.exe'
  },
  cmd: {
    key: 'cmd',
    label: 'Command Prompt',
    processNames: ['cmd', 'WindowsTerminal'],
    titleKeywords: ['command prompt'],
    launchTarget: 'cmd.exe'
  },
  camera: {
    key: 'camera',
    label: 'Kamera',
    processNames: ['WindowsCamera', 'ApplicationFrameHost'],
    titleKeywords: ['camera', 'kamera'],
    launchTarget: 'microsoft.windows.camera:'
  },
  explorer: {
    key: 'explorer',
    label: 'File Explorer',
    processNames: ['explorer'],
    titleKeywords: ['file explorer', 'explorer'],
    launchTarget: 'explorer.exe'
  },
  notepad: {
    key: 'notepad',
    label: 'Notepad',
    processNames: ['Notepad', 'notepad'],
    titleKeywords: ['notepad'],
    launchTarget: 'notepad.exe'
  },
  calculator: {
    key: 'calculator',
    label: 'Kalkulator',
    processNames: ['CalculatorApp', 'ApplicationFrameHost'],
    titleKeywords: ['calculator', 'kalkulator'],
    launchTarget: 'calc.exe'
  },
  settings: {
    key: 'settings',
    label: 'Pengaturan Windows',
    processNames: ['SystemSettings', 'ApplicationFrameHost'],
    titleKeywords: ['settings', 'pengaturan'],
    launchTarget: 'ms-settings:'
  },
  chrome: {
    key: 'chrome',
    label: 'Google Chrome',
    processNames: ['chrome'],
    titleKeywords: ['chrome'],
    launchTarget: 'chrome.exe'
  },
  edge: {
    key: 'edge',
    label: 'Microsoft Edge',
    processNames: ['msedge'],
    titleKeywords: ['edge'],
    launchTarget: 'msedge.exe'
  },
  browser: {
    key: 'browser',
    label: 'Browser',
    processNames: ['chrome', 'msedge', 'firefox', 'brave'],
    titleKeywords: ['chrome', 'edge', 'firefox', 'brave'],
    launchTarget: 'https://www.google.com'
  },
  spotify: {
    key: 'spotify',
    label: 'Spotify',
    processNames: ['Spotify'],
    titleKeywords: ['spotify'],
    launchTarget: 'spotify:'
  },
  telegram: {
    key: 'telegram',
    label: 'Telegram',
    processNames: ['Telegram'],
    titleKeywords: ['telegram'],
    launchTarget: 'shell:AppsFolder\\TelegramMessengerLLP.TelegramDesktop_t4vj0pshhgkwm!Telegram.TelegramDesktop.Store',
    fallbackTarget: 'tg://'
  },
  vscode: {
    key: 'vscode',
    label: 'VS Code',
    processNames: ['Code'],
    titleKeywords: ['visual studio code'],
    launchTarget: 'code'
  },
  discord: {
    key: 'discord',
    label: 'Discord',
    processNames: ['Discord'],
    titleKeywords: ['discord'],
    launchTarget: 'discord:',
    fallbackUrl: 'https://discord.com/app'
  },
  instagram: {
    key: 'instagram',
    label: 'Instagram',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['instagram'],
    launchTarget: 'https://www.instagram.com'
  },
  tiktok: {
    key: 'tiktok',
    label: 'TikTok',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['tiktok'],
    launchTarget: 'https://www.tiktok.com'
  },
  facebook: {
    key: 'facebook',
    label: 'Facebook',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['facebook'],
    launchTarget: 'https://www.facebook.com'
  },
  twitter: {
    key: 'twitter',
    label: 'X (Twitter)',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['twitter', 'x.com', '/ x'],
    launchTarget: 'https://x.com'
  },
  github: {
    key: 'github',
    label: 'GitHub',
    processNames: ['chrome', 'msedge'],
    titleKeywords: ['github'],
    launchTarget: 'https://github.com'
  },
  gmail: {
    key: 'gmail',
    label: 'Gmail',
    processNames: ['chrome', 'msedge'],
    titleKeywords: ['gmail', 'inbox'],
    launchTarget: 'https://mail.google.com'
  },
  netflix: {
    key: 'netflix',
    label: 'Netflix',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['netflix'],
    launchTarget: 'https://www.netflix.com'
  },
  chatgpt: {
    key: 'chatgpt',
    label: 'ChatGPT',
    processNames: ['chrome', 'msedge', 'ChatGPT'],
    titleKeywords: ['chatgpt'],
    launchTarget: 'https://chatgpt.com'
  },
  canva: {
    key: 'canva',
    label: 'Canva',
    processNames: ['Canva', 'chrome', 'msedge'],
    titleKeywords: ['canva'],
    launchTarget: 'shell:AppsFolder\\com.canva.CanvaDesktop',
    fallbackUrl: 'https://www.canva.com'
  },
  google: {
    key: 'google',
    label: 'Google',
    processNames: ['chrome', 'msedge'],
    titleKeywords: ['google'],
    launchTarget: 'https://www.google.com'
  },
  maps: {
    key: 'maps',
    label: 'Google Maps',
    processNames: ['chrome', 'msedge'],
    titleKeywords: ['google maps'],
    launchTarget: 'https://maps.google.com'
  },
  drive: {
    key: 'drive',
    label: 'Google Drive',
    processNames: ['chrome', 'msedge'],
    titleKeywords: ['google drive'],
    launchTarget: 'https://drive.google.com'
  },
  youtube_music: {
    key: 'youtube_music',
    label: 'YouTube Music',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['youtube music'],
    launchTarget: 'https://music.youtube.com'
  },
  word: {
    key: 'word',
    label: 'Microsoft Word',
    processNames: ['WINWORD'],
    titleKeywords: ['word'],
    launchTarget: 'winword'
  },
  excel: {
    key: 'excel',
    label: 'Microsoft Excel',
    processNames: ['EXCEL'],
    titleKeywords: ['excel'],
    launchTarget: 'excel'
  },
  powerpoint: {
    key: 'powerpoint',
    label: 'PowerPoint',
    processNames: ['POWERPNT'],
    titleKeywords: ['powerpoint'],
    launchTarget: 'powerpnt'
  },
  paint: {
    key: 'paint',
    label: 'Paint',
    processNames: ['mspaint'],
    titleKeywords: ['paint'],
    launchTarget: 'mspaint.exe'
  },
  store: {
    key: 'store',
    label: 'Microsoft Store',
    processNames: ['WinStore.App', 'ApplicationFrameHost'],
    titleKeywords: ['microsoft store'],
    launchTarget: 'ms-windows-store:'
  },
  taskmgr: {
    key: 'taskmgr',
    label: 'Task Manager',
    processNames: ['Taskmgr'],
    titleKeywords: ['task manager'],
    launchTarget: 'taskmgr.exe'
  },
  snip: {
    key: 'snip',
    label: 'Snipping Tool',
    processNames: ['SnippingTool', 'ScreenClippingHost'],
    titleKeywords: ['snipping tool'],
    launchTarget: 'ms-screenclip:'
  },
  photos: {
    key: 'photos',
    label: 'Photos',
    processNames: ['Microsoft.Photos', 'Photos', 'ApplicationFrameHost'],
    titleKeywords: ['photos', 'foto'],
    launchTarget: 'ms-photos:'
  },
  clock: {
    key: 'clock',
    label: 'Jam / Alarm',
    processNames: ['Time', 'ApplicationFrameHost'],
    titleKeywords: ['clock', 'jam'],
    launchTarget: 'ms-clock:'
  },
  zoom: {
    key: 'zoom',
    label: 'Zoom',
    processNames: ['Zoom'],
    titleKeywords: ['zoom'],
    launchTarget: 'zoommtg:'
  },
  steam: {
    key: 'steam',
    label: 'Steam',
    processNames: ['steam'],
    titleKeywords: ['steam'],
    launchTarget: 'steam:'
  },
  capcut: {
    key: 'capcut',
    label: 'CapCut',
    processNames: ['CapCut'],
    titleKeywords: ['capcut'],
    launchTarget: 'shell:AppsFolder\\Bytedance.CapCut',
    fallbackTarget: 'capcut:'
  },
  vlc: {
    key: 'vlc',
    label: 'VLC Media Player',
    processNames: ['vlc'],
    titleKeywords: ['vlc'],
    launchTarget: 'vlc.exe'
  },
  outlook: {
    key: 'outlook',
    label: 'Outlook',
    processNames: ['OUTLOOK', 'olk'],
    titleKeywords: ['outlook'],
    launchTarget: 'outlookmail:'
  },
  control_panel: {
    key: 'control_panel',
    label: 'Control Panel',
    processNames: ['explorer'],
    titleKeywords: ['control panel'],
    launchTarget: 'control.exe'
  },
  blender: {
    key: 'blender',
    label: 'Blender',
    processNames: ['blender'],
    titleKeywords: ['blender'],
    launchTarget: 'blender.exe'
  },
  spss: {
    key: 'spss',
    label: 'IBM SPSS Statistics',
    processNames: ['stats'],
    titleKeywords: ['spss', 'statistics'],
    launchTarget: 'stats.exe'
  },
  smadav: {
    key: 'smadav',
    label: 'SMADAV',
    processNames: ['SMΔRTP', 'Smadav', 'smadav'],
    titleKeywords: ['smadav'],
    launchTarget: 'smadav'
  },
  life_observer: {
    key: 'life_observer',
    label: 'Life Observer',
    processNames: ['Life Observer', 'electron'],
    titleKeywords: ['life observer'],
    launchTarget: 'shell:AppsFolder\\com.antigravity.lifeobserver'
  },
  claude: {
    key: 'claude',
    label: 'Claude',
    processNames: ['Claude', 'claude'],
    titleKeywords: ['claude'],
    launchTarget: 'shell:AppsFolder\\Claude_pzs8sxrjxfjjc!Claude'
  },
  media_player: {
    key: 'media_player',
    label: 'Media Player',
    processNames: ['Microsoft.Media.Player', 'ApplicationFrameHost'],
    titleKeywords: ['media player'],
    launchTarget: 'shell:AppsFolder\\Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic'
  },
  sound_recorder: {
    key: 'sound_recorder',
    label: 'Sound Recorder',
    processNames: ['SoundRecorder', 'ApplicationFrameHost'],
    titleKeywords: ['sound recorder', 'perekam suara'],
    launchTarget: 'shell:AppsFolder\\Microsoft.WindowsSoundRecorder_8wekyb3d8bbwe!App'
  },
  sticky_notes: {
    key: 'sticky_notes',
    label: 'Sticky Notes',
    processNames: ['Microsoft.Notes', 'ApplicationFrameHost'],
    titleKeywords: ['sticky notes'],
    launchTarget: 'shell:AppsFolder\\Microsoft.MicrosoftStickyNotes_8wekyb3d8bbwe!App'
  },
  weather: {
    key: 'weather',
    label: 'Weather',
    processNames: ['Microsoft.Msn.Weather', 'ApplicationFrameHost'],
    titleKeywords: ['weather', 'cuaca'],
    launchTarget: 'shell:AppsFolder\\Microsoft.BingWeather_8wekyb3d8bbwe!App'
  },
  todo: {
    key: 'todo',
    label: 'Microsoft To Do',
    processNames: ['Todo', 'ApplicationFrameHost'],
    titleKeywords: ['to do'],
    launchTarget: 'shell:AppsFolder\\Microsoft.Todos_8wekyb3d8bbwe!App'
  },
  teams: {
    key: 'teams',
    label: 'Microsoft Teams',
    processNames: ['ms-teams', 'Teams'],
    titleKeywords: ['teams'],
    launchTarget: 'shell:AppsFolder\\MSTeams_8wekyb3d8bbwe!MSTeams'
  },
  security: {
    key: 'security',
    label: 'Windows Security',
    processNames: ['SecHealthUI', 'ApplicationFrameHost'],
    titleKeywords: ['windows security', 'keamanan windows'],
    launchTarget: 'shell:AppsFolder\\Microsoft.SecHealthUI_8wekyb3d8bbwe!SecHealthUI'
  },
  realtek: {
    key: 'realtek',
    label: 'Realtek Audio Console',
    processNames: ['RtkUWP', 'ApplicationFrameHost'],
    titleKeywords: ['realtek'],
    launchTarget: 'shell:AppsFolder\\RealtekSemiconductorCorp.RealtekAudioControl_dt26b99r8h8gj!App'
  },
  phone_link: {
    key: 'phone_link',
    label: 'Phone Link',
    processNames: ['PhoneExperienceHost', 'ApplicationFrameHost'],
    titleKeywords: ['phone link'],
    launchTarget: 'shell:AppsFolder\\Microsoft.YourPhone_8wekyb3d8bbwe!App'
  },
  charmap: {
    key: 'charmap',
    label: 'Character Map',
    processNames: ['charmap'],
    titleKeywords: ['character map'],
    launchTarget: 'charmap.exe'
  },
  copilot: {
    key: 'copilot',
    label: 'Copilot',
    processNames: ['Copilot', 'WebViewHost', 'ApplicationFrameHost'],
    titleKeywords: ['copilot'],
    launchTarget: 'shell:AppsFolder\\Microsoft.MicrosoftOfficeHub_8wekyb3d8bbwe!Microsoft.MicrosoftOfficeHub'
  },
  onedrive: {
    key: 'onedrive',
    label: 'OneDrive',
    processNames: ['OneDrive', 'explorer'],
    titleKeywords: ['onedrive'],
    launchTarget: 'shell:AppsFolder\\Microsoft.SkyDrive.Desktop'
  },
  xbox: {
    key: 'xbox',
    label: 'Xbox',
    processNames: ['XboxPcApp', 'ApplicationFrameHost'],
    titleKeywords: ['xbox'],
    launchTarget: 'shell:AppsFolder\\Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App'
  },
  power_automate: {
    key: 'power_automate',
    label: 'Power Automate',
    processNames: ['PAD.Console.Host'],
    titleKeywords: ['power automate'],
    launchTarget: 'shell:AppsFolder\\Microsoft.PowerAutomateDesktop_8wekyb3d8bbwe!PAD.Console'
  },
  this_pc: {
    key: 'this_pc',
    label: 'This PC',
    processNames: ['explorer'],
    titleKeywords: ['this pc', 'file explorer'],
    launchTarget: 'shell:MyComputerFolder'
  },
  recycle_bin: {
    key: 'recycle_bin',
    label: 'Recycle Bin',
    processNames: ['explorer'],
    titleKeywords: ['recycle bin'],
    launchTarget: 'shell:RecycleBinFolder'
  }
};

const WA_CONTACT_ALIASES = [
  {
    re: /^(?:@?redii[\s_]*rm(?:\s*\(you\))?|redii|redi[\s_]*rm|readi[\s_]*rm|ready[\s_]*rm|redi|readi|ready|redy|reddy|readdy|rady|radi|raedi|raedy|reidi|reedi|redd|wa\s+saya|chat\s+saya|nomor\s+saya|akun\s+saya|diri\s+sendiri)$/i,
    primary: 'redii_rm',
    searchQuery: 'redii_rm',
    label: '@redii_rm (You)',
    alts: ['@redii_rm (You)', '@redii_rm', 'redii_rm', 'redii rm', 'redii']
  },
  {
    re: /^(?:(?:ceo|c\.?e\.?o\.?|sio|cio|seo|zio|see\s*o|si\s*o)\s+)?(?:grace|gres|greys|greis|grase|grese|graes|grac|grays|graice|grece|grais|grees|grez|grease|gray|grey|greece|greas|grash|gresh|geres|geris|graise|graeys|graci|gracia|graces|gress|grases)$/i,
    primary: 'CEO Grace',
    searchQuery: 'CEO Grace',
    label: 'CEO Grace',
    alts: ['CEO Grace', 'Grace', 'Gres', 'Grase', 'Greys', 'Greis']
  },
  {
    re: /^(?:(?:presiden|president|pres)\s+)?(?:sri|srii|srie|sriy|seri|serii)$/i,
    primary: 'President Srii',
    searchQuery: 'President Srii',
    label: 'President Srii',
    alts: ['President Srii', 'Srii', 'Sri']
  },
  {
    re: /^(?:(?:ceo|c\.?e\.?o\.?|sio|cio|seo)\s+)?(?:shafira|safira|syafira|savira|shavira|safir)$/i,
    primary: 'CEO shafira',
    searchQuery: 'CEO shafira',
    label: 'CEO shafira',
    alts: ['CEO shafira', 'shafira', 'safira', 'syafira']
  },
  {
    re: /^(?:(?:ceo|c\.?e\.?o\.?|sio|cio|seo)\s+)?(?:azizah|asizah|aziza|asiza|azisah|azizzah)$/i,
    primary: 'CEO Azizah',
    searchQuery: 'CEO Azizah',
    label: 'CEO Azizah',
    alts: ['CEO Azizah', 'Azizah', 'Asizah']
  },
  {
    re: /^(?:(?:ceo|c\.?e\.?o\.?|sio|cio|seo)\s+)?(?:lutfi|luthfi|lutfy|lutpi|luthfy)$/i,
    primary: 'CEO lutfi',
    searchQuery: 'CEO lutfi',
    label: 'CEO lutfi',
    alts: ['CEO lutfi', 'lutfi', 'luthfi']
  },
  {
    re: /^(?:(?:ceo|c\.?e\.?o\.?|sio|cio|seo)\s+)?(?:zulfa|zulfaa|sulfa|sulfaa)$/i,
    primary: 'CEO Zulfaa',
    searchQuery: 'CEO Zulfaa',
    label: 'CEO Zulfaa',
    alts: ['CEO Zulfaa', 'Zulfaa', 'Zulfa']
  },
  {
    re: /^(?:(?:bang|bg|abang|abng)\s+)?(?:kristo|christo|kristho|kristoh|krisko|crisp)$/i,
    primary: 'Bang Kristo',
    searchQuery: 'Bang Kristo',
    label: 'Bang Kristo',
    alts: ['Bang Kristo', 'Kristo', 'Christo']
  },
  {
    re: /^(?:(?:bang|bg|abang|abng)\s+)?(?:reno|rheno|renoh|rino)$/i,
    primary: 'Bang Reno',
    searchQuery: 'Bang Reno',
    label: 'Bang Reno',
    alts: ['Bang Reno', 'Reno', 'Rheno']
  },
  {
    re: /^(?:(?:kak|ka|k|kakak)\s+)?(?:malo|maloh|mallo)$/i,
    primary: 'Kak Malo',
    searchQuery: 'Kak Malo',
    label: 'Kak Malo',
    alts: ['Kak Malo', 'Malo']
  },
  {
    re: /^(?:(?:bu|buk|ibu)\s+)?(?:diyah|dyah|diya|dia|diyahh)$/i,
    primary: 'Bu Diyah',
    searchQuery: 'Bu Diyah',
    label: 'Bu Diyah',
    alts: ['Bu Diyah', 'Diyah', 'Dyah']
  },
  {
    re: /^(?:monica|monika|monik|monikaa|monikah)$/i,
    primary: 'Monica',
    searchQuery: 'Monica',
    label: 'Monica',
    alts: ['Monica', 'Monika']
  },
  {
    re: /^(?:(?:humas|humus)(?:\s+(?:h\.?\s*m\.?\s*p\.?|hmp))?)$/i,
    primary: 'HUMAS HMP',
    searchQuery: 'HUMAS HMP',
    label: 'HUMAS HMP',
    alts: ['HUMAS HMP', 'Humas HMP']
  }
];

const APP_ALIASES = [
  { re: /\b(?:antigravity|anti\s*gravity|anti\s*graviti|anti\s*gravitty|anti\s*graffiti|antigraffiti|anti\s*grafitti|anti\s*grafiti|antigrafiti|anti\s*grafity|antigrafity|anti\s*grafitty|anti\s*krabiti|antikrabiti|anti\s*kravity|anti\s*kraviti|anti\s*grabiti|anti\s*grabity|anti\s*grovity)\b/i, key: 'antigravity' },
  { re: /\b(?:youtube\s*music|yt\s*music)\b/i, key: 'youtube_music' },
  { re: /\b(?:youtube|you\s*tube|yu\s*tub|yt)\b/i, key: 'youtube' },
  { re: /\b(?:whatsapp|whats\s*app|wa|we\s*a)\b/i, key: 'whatsapp' },
  { re: /\b(?:file\s*explorer|file\s*manager|explorer|folder\s*saya)\b/i, key: 'explorer' },
  { re: /\b(?:windows\s*terminal|terminal)\b/i, key: 'terminal' },
  { re: /\b(?:powershell|power\s*shell)\b/i, key: 'powershell' },
  { re: /\b(?:command\s*prompt|cmd)\b/i, key: 'cmd' },
  { re: /\b(?:camera|kamera)\b/i, key: 'camera' },
  { re: /\b(?:notepad|catatan)\b/i, key: 'notepad' },
  { re: /\b(?:calculator|kalkulator|calc)\b/i, key: 'calculator' },
  { re: /\b(?:windows\s*settings|pengaturan|settings)\b/i, key: 'settings' },
  { re: /\b(?:google\s*chrome|chrome)\b/i, key: 'chrome' },
  { re: /\b(?:microsoft\s*edge|edge)\b/i, key: 'edge' },
  { re: /\b(?:browser|peramban|web)\b/i, key: 'browser' },
  { re: /\b(?:spotify)\b/i, key: 'spotify' },
  { re: /\b(?:telegram)\b/i, key: 'telegram' },
  { re: /\b(?:vs\s*code|vscode|visual\s*studio\s*code)\b/i, key: 'vscode' },
  { re: /\b(?:discord)\b/i, key: 'discord' },
  { re: /\b(?:instagram|ig)\b/i, key: 'instagram' },
  { re: /\b(?:tiktok|tik\s*tok)\b/i, key: 'tiktok' },
  { re: /\b(?:facebook|fb)\b/i, key: 'facebook' },
  { re: /\b(?:twitter|aplikasi\s+x)\b/i, key: 'twitter' },
  { re: /\b(?:github|git\s*hub)\b/i, key: 'github' },
  { re: /\b(?:gmail|email\s*google)\b/i, key: 'gmail' },
  { re: /\b(?:netflix)\b/i, key: 'netflix' },
  { re: /\b(?:chatgpt|chat\s*gpt)\b/i, key: 'chatgpt' },
  { re: /\b(?:canva)\b/i, key: 'canva' },
  { re: /\b(?:google\s*maps|maps|peta)\b/i, key: 'maps' },
  { re: /\b(?:google\s*drive|drive)\b/i, key: 'drive' },
  { re: /\b(?:google)\b/i, key: 'google' },
  { re: /\b(?:microsoft\s*word|ms\s*word|word)\b/i, key: 'word' },
  { re: /\b(?:microsoft\s*excel|ms\s*excel|excel)\b/i, key: 'excel' },
  { re: /\b(?:power\s*point|powerpoint|ppt)\b/i, key: 'powerpoint' },
  { re: /\b(?:paint|mspaint)\b/i, key: 'paint' },
  { re: /\b(?:microsoft\s*store|store|toko\s*aplikasi)\b/i, key: 'store' },
  { re: /\b(?:task\s*manager|pengelola\s*tugas)\b/i, key: 'taskmgr' },
  { re: /\b(?:snipping\s*tool|screenshot\s*tool|tangkap\s*layar)\b/i, key: 'snip' },
  { re: /\b(?:photos|galeri|foto)\b/i, key: 'photos' },
  { re: /\b(?:clock|alarm|timer)\b/i, key: 'clock' },
  { re: /\b(?:zoom)\b/i, key: 'zoom' },
  { re: /\b(?:steam)\b/i, key: 'steam' },
  { re: /\b(?:capcut|cap\s*cut)\b/i, key: 'capcut' },
  { re: /\b(?:vlc)\b/i, key: 'vlc' },
  { re: /\b(?:outlook)\b/i, key: 'outlook' },
  { re: /\b(?:control\s*panel|panel\s*kontrol)\b/i, key: 'control_panel' },
  { re: /\b(?:blender(?:\s*5(?:\.\d+)?)?|blander|blendr)\b/i, key: 'blender' },
  { re: /\b(?:ibm\s*spss(?:\s*statistics)?(?:\s*27)?|spss(?:\s*27)?|es\s*pss|ess\s*pss)\b/i, key: 'spss' },
  { re: /\b(?:smad[aΔ∆]v|smadav|smadaf|semadaf)\b/i, key: 'smadav' },
  { re: /\b(?:life\s*observer)\b/i, key: 'life_observer' },
  { re: /\b(?:claude)\b/i, key: 'claude' },
  { re: /\b(?:media\s*player|pemutar\s*media)\b/i, key: 'media_player' },
  { re: /\b(?:sound\s*recorder|voice\s*recorder|perekam\s*suara)\b/i, key: 'sound_recorder' },
  { re: /\b(?:sticky\s*notes|catatan\s*tempel)\b/i, key: 'sticky_notes' },
  { re: /\b(?:weather|cuaca)\b/i, key: 'weather' },
  { re: /\b(?:microsoft\s*to\s*do|to\s*do|todo)\b/i, key: 'todo' },
  { re: /\b(?:microsoft\s*teams|teams)\b/i, key: 'teams' },
  { re: /\b(?:windows\s*security|keamanan\s*windows|defender)\b/i, key: 'security' },
  { re: /\b(?:realtek(?:\s*audio)?)\b/i, key: 'realtek' },
  { re: /\b(?:phone\s*link|tautan\s*telepon)\b/i, key: 'phone_link' },
  { re: /\b(?:character\s*map|charmap|peta\s*karakter)\b/i, key: 'charmap' },
  { re: /\b(?:copilot)\b/i, key: 'copilot' },
  { re: /\b(?:one\s*drive|onedrive)\b/i, key: 'onedrive' },
  { re: /\b(?:xbox)\b/i, key: 'xbox' },
  { re: /\b(?:power\s*automate)\b/i, key: 'power_automate' },
  { re: /\b(?:this\s*pc|my\s*computer|komputer\s*saya)\b/i, key: 'this_pc' },
  { re: /\b(?:recycle\s*bin|tempat\s*sampah)\b/i, key: 'recycle_bin' }
];

module.exports = {
  APP_MAP,
  WA_CONTACT_ALIASES,
  APP_ALIASES
};
