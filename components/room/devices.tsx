import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Link2, Monitor, Tablet } from 'lucide-react';
import { lessonPath } from '@/lib/lesson-mode';
import { Button, Modal } from '../ui';

export function PairTablet({ lessonId, close }: { lessonId: string; close: () => void }) {
  const [copied, copy] = useState<'copied' | 'manual' | ''>('');
  const link = window.location.origin + lessonPath(lessonId, 'board');
  const loopback =
    location.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  async function share() {
    try {
      await navigator.clipboard.writeText(link);
      copy('copied');
    } catch {
      copy('manual');
    }
  }
  return (
    <Modal
      title="Ноутбук + планшет"
      close={close}
      description="Звонок останется здесь. На планшете откроется общая доска без камеры и микрофона."
    >
      <div className="device-pair">
        {!loopback && (
          <div className="device-qr">
            <QRCodeSVG
              value={link}
              marginSize={4}
              size={192}
              level="M"
              fgColor="#102d22"
              role="img"
              aria-label="QR-код доски занятия"
            />
          </div>
        )}
        <div className="device-steps">
          <div>
            <Tablet size={20} />
            <p>
              <strong>На планшете</strong>
              {loopback
                ? 'Для локальной версии запустите «Подключить iPad.command» на Mac. Откройте выданный адрес на iPad.'
                : 'Наведите камеру на QR-код и войдите в свой аккаунт.'}
            </p>
          </div>
          <div>
            <Monitor size={20} />
            <p>
              <strong>Уже вошли?</strong>В том же аккаунте откройте занятие и нажмите «Только доска».
            </p>
          </div>
          {!loopback && (
            <Button variant="secondary" size="sm" onClick={share}>
              {copied === 'copied' ? <Check /> : <Link2 />}
              {copied === 'copied' ? 'Ссылка скопирована' : 'Скопировать ссылку'}
            </Button>
          )}
        </div>
      </div>
      {copied === 'manual' && (
        <input
          readOnly
          aria-label="Ссылка на доску"
          value={link}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </Modal>
  );
}
