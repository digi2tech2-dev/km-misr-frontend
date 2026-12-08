import React from 'react';
import { CheckCircle2, Mail } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';

const TwoFactorCard = ({ email }) => {
  const { language } = useLanguage();
  const isEnglish = language === 'en';

  const [name, domain] = String(email || '').split('@');
  const maskedEmail = name && domain
    ? `${name.slice(0, 2)}***@${domain}`
    : '—';

  return (
    <section className="rounded-2xl border border-current/10 p-5 space-y-4">
      <div className="flex items-center gap-3">
        <CheckCircle2 className="h-6 w-6 text-emerald-500" />
        <div>
          <h3 className="font-semibold">
            {isEnglish
              ? 'Two-factor authentication'
              : 'المصادقة الثنائية'}
          </h3>
          <span className="text-sm text-emerald-500">
            {isEnglish
              ? 'Always enabled'
              : 'مفعلة بشكل إجباري'}
          </span>
        </div>
      </div>

      <p className="text-sm opacity-80">
        {isEnglish
          ? 'A verification code is required every time you sign in. This protection cannot be disabled.'
          : 'يجب إدخال رمز التحقق عند تسجيل الدخول. لا يمكن تعطيل هذه الحماية.'}
      </p>

      <div className="flex items-center gap-2 text-sm">
        <Mail className="h-4 w-4" />
        <span dir="ltr">{maskedEmail}</span>
      </div>
    </section>
  );
};

export default TwoFactorCard;
