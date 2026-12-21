import type { Mailer, SmsGateway, SmsSendResult } from '../../src/integrations/ports.ts';

export class FakeSmsGateway implements SmsGateway {
  readonly sent: { phone: string; text: string }[] = [];
  nextResult: SmsSendResult = { status: 'accepted' };

  async send(phone: string, text: string): Promise<SmsSendResult> {
    this.sent.push({ phone, text });
    return this.nextResult;
  }
}

export class FakeMailer implements Mailer {
  readonly sent: { to: string; subject: string; text: string }[] = [];

  async send(to: string, subject: string, text: string): Promise<void> {
    this.sent.push({ to, subject, text });
  }
}
