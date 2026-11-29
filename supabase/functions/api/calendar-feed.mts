// 订阅链接（免设定）：/cal/<签名>.ics
// 在 Google 日历「新增日历 → 透过网址」贴上即可。Google 每隔几小时更新一次；不支援颜色和通知。
// 现在每个帐号有自己的日历：旧的「所有行程」订阅链接会看到别人的日历，所以停用（旧的产生程式在 git 历史里）
export function handleFeed(_req: Request, _file: string): Response {
  return new Response("This subscription link is no longer available. Use Google Calendar sync instead.", { status: 410 });
}
