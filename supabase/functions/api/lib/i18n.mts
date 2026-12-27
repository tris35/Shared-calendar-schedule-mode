// 服务器端的多语言：错误讯息、Google 日历活动说明
export type Lang = "en" | "zh" | "zh-TW" | "ms";
export const LANG_CODES: Lang[] = ["en", "zh", "zh-TW", "ms"];
export const normLang = (l: any): Lang => (LANG_CODES.includes(l) ? l : "en");
export const langFrom = (req: Request) => normLang(req.headers.get("x-lang"));

// 服务器内部用简体中文写错误讯息，回传前依语言翻译（$1、$2 是括号里抓到的内容）
const T: [RegExp, Record<Exclude<Lang, "zh">, string>][] = [
  [/^这个日历已经由 (.+) 同步 (\S+)，你不用再连接$/, { en: "This calendar is already synced with $2 by $1. You don't need to connect.", "zh-TW": "這個日曆已經由 $1 同步 $2，你不用再連接", ms: "Kalendar ini sudah disegerakkan dengan $2 oleh $1. Anda tidak perlu menyambung." }],
  [/^这个日历已经由 (.+) 同步 (\S+)$/, { en: "This calendar is already synced with $2 by $1", "zh-TW": "這個日曆已經由 $1 同步 $2", ms: "Kalendar ini sudah disegerakkan dengan $2 oleh $1" }],
  [/^(\S+) 已经由 (.+) 连接，你不用再连接$/, { en: "$1 is already connected by $2. You don't need to connect.", "zh-TW": "$1 已經由 $2 連接，你不用再連接", ms: "$1 sudah disambung oleh $2. Anda tidak perlu menyambung." }],
  [/^只有日历的创建者可以连接 Google 日历$/, { en: "Only the calendar's creator can connect Google Calendar", "zh-TW": "只有日曆的建立者可以連接 Google 日曆", ms: "Hanya pencipta kalendar boleh menyambung Google Calendar" }],
  [/^对方已经连接了自己的 Google 日历，请对方先取消连接$/, { en: "That person has their own Google Calendar connected. Ask them to disconnect it first.", "zh-TW": "對方已經連接了自己的 Google 日曆，請對方先取消連接", ms: "Orang itu sudah menyambung Google Calendar sendiri. Minta mereka putuskan dahulu." }],
  [/^请选择这个日历里的另一个人$/, { en: "Choose another person in this calendar", "zh-TW": "請選擇這個日曆裡的另一個人", ms: "Pilih orang lain dalam kalendar ini" }],
  [/^这个邀请不是给你的$/, { en: "This invite isn't for you", "zh-TW": "這個邀請不是給你的", ms: "Jemputan ini bukan untuk anda" }],
  [/^这个人已经在日历里了$/, { en: "This person is already in the calendar", "zh-TW": "這個人已經在日曆裡了", ms: "Orang ini sudah ada dalam kalendar" }],
  [/^只有创建者和管理员可以移除$/, { en: "Only the creator and admins can remove people", "zh-TW": "只有建立者和管理員可以移除", ms: "Hanya pencipta dan admin boleh mengeluarkan orang" }],
  [/^请输入正确的 Gmail 地址$/, { en: "Please enter a valid Gmail address", "zh-TW": "請輸入正確的 Gmail 地址", ms: "Sila masukkan alamat Gmail yang sah" }],
  [/^请输入正确的 Email 地址$/, { en: "Please enter a valid email address", "zh-TW": "請輸入正確的 Email 地址", ms: "Sila masukkan alamat e-mel yang sah" }],
  [/^请输入你的名字$/, { en: "Please enter your name", "zh-TW": "請輸入你的名字", ms: "Sila masukkan nama anda" }],
  [/^请输入名字$/, { en: "Please enter a name", "zh-TW": "請輸入名字", ms: "Sila masukkan nama" }],
  [/^请填写名字$/, { en: "Please enter a name", "zh-TW": "請填寫名字", ms: "Sila masukkan nama" }],
  [/^密码至少 6 个字，并包含 1 个特殊符号（例如 ! @ # \$ %）$/, { en: "Password needs at least 6 characters and 1 special character (e.g. ! @ # $ %)", "zh-TW": "密碼至少 6 個字，並包含 1 個特殊符號（例如 ! @ # $ %）", ms: "Kata laluan perlu sekurang-kurangnya 6 aksara dan 1 aksara khas (cth. ! @ # $ %)" }],
  [/^这个 Email 已经注册过了，请直接登录$/, { en: "This email is already registered. Please log in.", "zh-TW": "這個 Email 已經註冊過了，請直接登入", ms: "E-mel ini sudah didaftarkan. Sila log masuk." }],
  [/^忘记密码功能还没设定好，请联络管理员$/, { en: "Forgot password isn't set up yet — please contact the admin", "zh-TW": "忘記密碼功能還沒設定好，請聯絡管理員", ms: "Lupa kata laluan belum disediakan — sila hubungi pentadbir" }],
  [/^寄信失败，请稍后再试$/, { en: "Couldn't send the email — please try again later", "zh-TW": "寄信失敗，請稍後再試", ms: "Gagal menghantar e-mel — sila cuba lagi nanti" }],
  [/^请等 20 秒再要求新的验证码$/, { en: "Please wait 20 seconds before asking for a new code", "zh-TW": "請等 20 秒再要求新的驗證碼", ms: "Sila tunggu 20 saat sebelum meminta kod baharu" }],
  [/^验证码不正确或已过期$/, { en: "The code is wrong or has expired", "zh-TW": "驗證碼不正確或已過期", ms: "Kod salah atau telah tamat tempoh" }],
  [/^Email 或密码不正确$/, { en: "Incorrect email or password", "zh-TW": "Email 或密碼不正確", ms: "E-mel atau kata laluan salah" }],
  [/^要求太多次，请 1 小时后再试$/, { en: "Too many tries. Please try again in 1 hour.", "zh-TW": "要求太多次，請 1 小時後再試", ms: "Terlalu banyak cubaan. Sila cuba lagi dalam 1 jam." }],
  [/^错误太多次，请 15 分钟后再试$/, { en: "Too many wrong attempts. Please try again in 15 minutes.", "zh-TW": "錯誤太多次，請 15 分鐘後再試", ms: "Terlalu banyak cubaan salah. Sila cuba lagi dalam 15 minit." }],
  [/^请先登录$/, { en: "Please log in first", "zh-TW": "請先登入", ms: "Sila log masuk dahulu" }],
  [/^登录已过期，请重新登录$/, { en: "Your login has expired. Please log in again.", "zh-TW": "登入已過期，請重新登入", ms: "Log masuk anda telah tamat. Sila log masuk semula." }],
  [/^请重新登录$/, { en: "Please log in again", "zh-TW": "請重新登入", ms: "Sila log masuk semula" }],
  [/^原密码不正确$/, { en: "Current password is incorrect", "zh-TW": "原密碼不正確", ms: "Kata laluan semasa salah" }],
  [/^找不到$/, { en: "Not found", "zh-TW": "找不到", ms: "Tidak dijumpai" }],
  [/^找不到照片$/, { en: "Photo not found", "zh-TW": "找不到照片", ms: "Foto tidak dijumpai" }],
  [/^照片太大（上限 4MB）$/, { en: "Photo is too large (max 4 MB)", "zh-TW": "照片太大（上限 4MB）", ms: "Foto terlalu besar (maks 4 MB)" }],
  [/^请输入文字或选择照片$/, { en: "Write something or choose a photo", "zh-TW": "請輸入文字或選擇照片", ms: "Tulis sesuatu atau pilih foto" }],
  [/^内容不能为空$/, { en: "Can't be empty", "zh-TW": "內容不能為空", ms: "Tidak boleh kosong" }],
  [/^请填写标题$/, { en: "Please enter a title", "zh-TW": "請填寫標題", ms: "Sila masukkan tajuk" }],
  [/^请填写开始时间$/, { en: "Please enter a start time", "zh-TW": "請填寫開始時間", ms: "Sila masukkan masa mula" }],
  [/^结束时间不能早于开始时间$/, { en: "End can't be before start", "zh-TW": "結束時間不能早於開始時間", ms: "Masa tamat tidak boleh sebelum masa mula" }],
  [/^无效的颜色标签$/, { en: "Invalid colour label", "zh-TW": "無效的顏色標籤", ms: "Label warna tidak sah" }],
  [/^无效时间: (.*)$/, { en: "Invalid time: $1", "zh-TW": "無效時間：$1", ms: "Masa tidak sah: $1" }],
  [/^无效的时区$/, { en: "Invalid time zone", "zh-TW": "無效的時區", ms: "Zon waktu tidak sah" }],
  [/^这个日历没有修改权限，不能双向同步$/, { en: "You can't edit this calendar, so it can't be synced both ways", "zh-TW": "這個日曆沒有修改權限，不能雙向同步", ms: "Anda tidak boleh mengedit kalendar ini, jadi ia tidak boleh disegerakkan dua hala" }],
  [/^(\S+) 已经由 (.+) 连接到另一个日历$/, { en: "$1 is already linked to another calendar by $2.", "zh-TW": "$1 已經由 $2 連接到另一個日曆", ms: "$1 sudah disambung ke kalendar lain oleh $2." }],
  [/^这个日历还没连接 Google 日历$/, { en: "This calendar isn't linked to Google Calendar yet", "zh-TW": "這個日曆還沒連接 Google 日曆", ms: "Kalendar ini belum disambung ke Kalendar Google" }],
  [/^你还没连接 Google 日历$/, { en: "You haven't connected Google Calendar yet", "zh-TW": "你還沒連接 Google 日曆", ms: "Anda belum menyambung Kalendar Google" }],
  [/^App 还没设定 Google 登录.*$/, { en: "The app owner hasn't finished the one-time Google setup yet (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in Supabase)", "zh-TW": "App 管理員還沒完成 Google 設定（Supabase 函數密鑰 GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET）", ms: "Pemilik aplikasi belum selesai persediaan Google (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET dalam Supabase)" }],
  [/^Google 授权已失效.*$/, { en: "Google access has expired. Reconnect Google Calendar in Settings.", "zh-TW": "Google 授權已失效，請到「設定」重新連接 Google 日曆", ms: "Akses Google telah tamat. Sambung semula Kalendar Google dalam Tetapan." }],
  [/^Google 登录失败：(.*)$/, { en: "Google sign-in failed: $1", "zh-TW": "Google 登入失敗：$1", ms: "Log masuk Google gagal: $1" }],
  [/^你取消了 Google 授权$/, { en: "You cancelled the Google permission", "zh-TW": "你取消了 Google 授權", ms: "Anda membatalkan kebenaran Google" }],
  [/^Google 授权失败：(.*)$/, { en: "Google permission failed: $1", "zh-TW": "Google 授權失敗：$1", ms: "Kebenaran Google gagal: $1" }],
  [/^连接已过期.*$/, { en: "The connection expired. Tap “Connect Google Calendar” again.", "zh-TW": "連接已過期，請重新按「連接 Google 日曆」", ms: "Sambungan tamat. Ketik “Sambung Kalendar Google” sekali lagi." }],
  [/^你选了 (.*)，但你填的是 (.*)。请重新连接，并在 Google 画面选择 .*$/, { en: "You chose $1, but you entered $2. Connect again and choose $2 on Google's screen.", "zh-TW": "你選了 $1，但你填的是 $2。請重新連接，並在 Google 畫面選擇 $2", ms: "Anda memilih $1, tetapi anda memasukkan $2. Sambung semula dan pilih $2 pada skrin Google." }],
  [/^Google 没有给长期授权.*$/, { en: "Google didn't grant lasting access. Remove this app at myaccount.google.com/permissions and connect again.", "zh-TW": "Google 沒有給長期授權，請到 myaccount.google.com/permissions 移除本 App 後再連接一次", ms: "Google tidak memberi akses berterusan. Buang aplikasi ini di myaccount.google.com/permissions dan sambung semula." }],
  [/^请在 Google 授权画面勾选「日历」权限$/, { en: "Please tick the “Calendar” permission on Google's screen", "zh-TW": "請在 Google 授權畫面勾選「日曆」權限", ms: "Sila tandakan kebenaran “Kalendar” pada skrin Google" }],
  [/^Google 日历上找不到（(.*)）$/, { en: "Not found in Google Calendar ($1)", "zh-TW": "Google 日曆上找不到（$1）", ms: "Tidak dijumpai dalam Kalendar Google ($1)" }],
  [/^只有管理员可以设定$/, { en: "Only the admin can change this", "zh-TW": "只有管理員可以設定", ms: "Hanya pentadbir boleh menukar ini" }],
  [/^电话号码不正确$/, { en: "The phone number isn't valid", "zh-TW": "電話號碼不正確", ms: "Nombor telefon tidak sah" }],
  [/^Google 日历错误 (\d+)：(.*)$/, { en: "Google Calendar error $1: $2", "zh-TW": "Google 日曆錯誤 $1：$2", ms: "Ralat Kalendar Google $1: $2" }],
  // 第 2 版
  [/^请选择模板$/, { en: "Please choose a template", "zh-TW": "請選擇模板", ms: "Sila pilih templat" }],
  [/^请选择负责人$/, { en: "Please choose the person in charge", "zh-TW": "請選擇負責人", ms: "Sila pilih orang yang bertanggungjawab" }],
  [/^无效的负责人$/, { en: "This person is not in the calendar", "zh-TW": "這個人不在日曆裡", ms: "Orang ini tiada dalam kalendar" }],
  [/^无效的模板$/, { en: "Invalid template", "zh-TW": "無效的模板", ms: "Templat tidak sah" }],
  [/^请选择\ Legends\ 或\ WM$/, { en: "Please choose Legends or WM", "zh-TW": "請選擇 Legends 或 WM", ms: "Sila pilih Legends atau WM" }],
  [/^请选择\ All\ Soft\ 或\ Non\-All\ Soft$/, { en: "Please choose All Soft or Non-All Soft", "zh-TW": "請選擇 All Soft 或 Non-All Soft", ms: "Sila pilih All Soft atau Non-All Soft" }],
  [/^请选择上门了解或\ VC了解$/, { en: "Please choose Visit or VC", "zh-TW": "請選擇上門了解或 VC了解", ms: "Sila pilih Lawatan atau VC" }],
  [/^模板格式不正确$/, { en: "Invalid template format", "zh-TW": "模板格式不正確", ms: "Format templat tidak sah" }],
  [/^请填写模板名称$/, { en: "Please enter a template name", "zh-TW": "請填寫模板名稱", ms: "Sila masukkan nama templat" }],
  [/^标签格式不正确$/, { en: "Invalid label format", "zh-TW": "標籤格式不正確", ms: "Format label tidak sah" }],
  [/^请填写标签名称$/, { en: "Please enter a label name", "zh-TW": "請填寫標籤名稱", ms: "Sila masukkan nama label" }],
  [/^无效的颜色标签$/, { en: "Invalid label colour", "zh-TW": "無效的顏色標籤", ms: "Warna label tidak sah" }],
  [/^标签太多了$/, { en: "Too many labels", "zh-TW": "標籤太多了", ms: "Terlalu banyak label" }],
  [/^请选择日期$/, { en: "Please choose a date", "zh-TW": "請選擇日期", ms: "Sila pilih tarikh" }],
  [/^日期不能早于\ 2026\ 年\ 10\ 月\ 1\ 日$/, { en: "The date can't be before 1 Oct 2026", "zh-TW": "日期不能早於 2026 年 10 月 1 日", ms: "Tarikh tidak boleh sebelum 1 Okt 2026" }],
  [/^请输入\ Rate$/, { en: "Please enter a rate", "zh-TW": "請輸入 Rate", ms: "Sila masukkan kadar" }],
  [/^你只能查看这个日历$/, { en: "You can only view this calendar", "zh-TW": "你只能查看這個日曆", ms: "Anda hanya boleh melihat kalendar ini" }],
  [/^请先建立或加入日历$/, { en: "Please create or join a calendar first", "zh-TW": "請先建立或加入日曆", ms: "Sila cipta atau sertai kalendar dahulu" }],
  [/^请换一个名字$/, { en: "Please choose another name", "zh-TW": "請換一個名字", ms: "Sila pilih nama lain" }],
  [/^无效的颜色$/, { en: "Invalid colour", "zh-TW": "無效的顏色", ms: "Warna tidak sah" }],
  [/^请选择生日的月和日$/, { en: "Please choose both the month and the day", "zh-TW": "請選擇生日的月和日", ms: "Sila pilih bulan dan hari" }],
  [/^生日日期不正确$/, { en: "That birthday date isn't valid", "zh-TW": "生日日期不正確", ms: "Tarikh lahir tidak sah" }],
  [/^只有\ Top\ Admin\ 可以批准$/, { en: "Only a Top Admin can approve", "zh-TW": "只有 Top Admin 可以批准", ms: "Hanya Top Admin boleh meluluskan" }],
  [/^至少要有一位\ Top\ Admin$/, { en: "There must be at least one Top Admin", "zh-TW": "至少要有一位 Top Admin", ms: "Mesti ada sekurang-kurangnya seorang Top Admin" }],
  [/^不能移除第一批管理员$/, { en: "The first admins can't be removed", "zh-TW": "不能移除第一批管理員", ms: "Admin pertama tidak boleh dibuang" }],
  [/^不能移除自己$/, { en: "You can't remove yourself", "zh-TW": "不能移除自己", ms: "Anda tidak boleh membuang diri sendiri" }],
  [/^照片空间已满，请联络管理员$/, { en: "Photo space is full — please contact an admin", "zh-TW": "照片空間已滿，請聯絡管理員", ms: "Ruang foto penuh — sila hubungi admin" }],
  [/^邀请连结无效或已经失效$/, { en: "This invite link is invalid or has expired", "zh-TW": "邀請連結無效或已經失效", ms: "Pautan jemputan tidak sah atau telah tamat" }],
];

export function tr(msg: string, lang: Lang) {
  if (lang === "zh") return msg;
  for (const [re, out] of T) if (re.test(msg)) return msg.replace(re, out[lang]);
  return msg;
}

// Google 日历 / 订阅链接里的活动说明文字
const DESC: Record<Lang, Record<string, string>> = {
  en: { posts: "💬 Comments & photos", uploaded: "uploaded a photo", view: "View photo", open: "Open in Shared Calendar (photos, comments)", anon: "Anonymous", calendar: "Shared Calendar", calDesc: "Synced automatically by the Shared Calendar app" },
  zh: { posts: "💬 留言与照片", uploaded: "上传了照片", view: "看照片", open: "在共享日历中打开（看照片、留言）", anon: "匿名", calendar: "共享日历", calDesc: "由共享日历 App 自动同步" },
  "zh-TW": { posts: "💬 留言與照片", uploaded: "上傳了照片", view: "看照片", open: "在共享日曆中打開（看照片、留言）", anon: "匿名", calendar: "共享日曆", calDesc: "由共享日曆 App 自動同步" },
  ms: { posts: "💬 Komen & foto", uploaded: "memuat naik foto", view: "Lihat foto", open: "Buka dalam Kalendar Bersama (foto, komen)", anon: "Tanpa nama", calendar: "Kalendar Bersama", calDesc: "Disegerakkan secara automatik oleh aplikasi Kalendar Bersama" },
};
export const desc = (lang: Lang, key: string) => DESC[lang][key] ?? DESC.en[key];
export const LOCALES: Record<Lang, string> = { en: "en-GB", zh: "zh-CN", "zh-TW": "zh-TW", ms: "ms-MY" };
