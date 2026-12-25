// Cloudflare Workers 不能直接连 Gmail 寄信：先回报还没设定（之后改用邮件服务的 API）
export default {
  createTransport() {
    return { async sendMail() { throw new Error("Cloudflare 版本还没设定寄信服务"); } };
  },
};
