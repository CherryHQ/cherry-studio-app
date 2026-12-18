import {
  BUILT_IN_AVATAR_SKILL_NAME,
  BUILT_IN_HTML_SKILL_NAME,
  BUILT_IN_SKILL_TITLES,
  type BuiltInSkillName,
} from '@cherrystudio/mobile-skills';

import type { AgentUserQuestions } from '@/shared/contracts/agent';
import type { AppLanguage } from '@/shared/utils/languages';

const copy: Record<
  AppLanguage,
  readonly [
    question: string,
    office: string,
    html: string,
    avatar: string,
    accept: string,
    decline: string,
  ]
> = {
  'zh-CN': [
    '为当前智能体启用 {{name}}？',
    '这是 Cherry Studio 的内置技能，可帮助制作可编辑的演示文稿、文档和表格。启用后会立即用于本次任务，之后仅为当前智能体保留。',
    '这是 Cherry Studio 的内置技能，可帮助制作独立的 HTML 网页文件。启用后会立即用于本次任务，之后仅为当前智能体保留。',
    '这是 Cherry Studio 的内置技能，可帮助创作透明底动态智能体头像并打包应用。启用后会立即用于本次任务，之后仅为当前智能体保留。',
    '启用并使用',
    '不用，不再询问',
  ],
  'zh-TW': [
    '要為目前的智能體啟用 {{name}} 嗎？',
    '這項 Cherry Studio 內建技能可協助製作可編輯的簡報、文件和試算表。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
    '這項 Cherry Studio 內建技能可協助製作獨立的 HTML 網頁檔案。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
    '這項 Cherry Studio 內建技能可協助創作透明底動態智能體頭像並打包套用。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
    '啟用並使用',
    '不用，不再詢問',
  ],
  'en-US': [
    'Enable {{name}} for this agent?',
    'This built-in skill helps create editable presentations, documents and spreadsheets. It will be used now and stay enabled for this agent only.',
    'This built-in skill helps create standalone HTML pages. It will be used now and stay enabled for this agent only.',
    'This built-in skill helps create and pack custom transparent animated agent avatars. It will be used now and stay enabled for this agent only.',
    'Enable and use',
    'No, don’t ask again',
  ],
  'de-DE': [
    '{{name}} für diesen Agenten aktivieren?',
    'Dieser integrierte Skill hilft beim Erstellen bearbeitbarer Präsentationen, Dokumente und Tabellen. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
    'Dieser integrierte Skill hilft beim Erstellen eigenständiger HTML-Seiten. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
    'Dieser integrierte Skill hilft beim Erstellen und Packen transparenter animierter Agenten-Avatare. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
    'Aktivieren und nutzen',
    'Nein, nicht erneut fragen',
  ],
  'ja-JP': [
    'このエージェントで {{name}} を有効にしますか？',
    '編集可能なスライド、文書、表計算ファイルを作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
    '単独で開ける HTML ファイルを作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
    '透過背景のアニメーション付きエージェントアバターを作成・パッケージ化する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
    '有効にして使う',
    '使わない（今後は確認しない）',
  ],
  'ru-RU': [
    'Включить {{name}} для этого агента?',
    'Встроенный навык помогает создавать редактируемые презентации, документы и таблицы. Он будет использован сейчас и останется включённым только для этого агента.',
    'Встроенный навык помогает создавать автономные HTML-страницы. Он будет использован сейчас и останется включённым только для этого агента.',
    'Встроенный навык помогает создавать и упаковывать анимированные аватары агентов с прозрачным фоном. Он будет использован сейчас и останется включённым только для этого агента.',
    'Включить и использовать',
    'Нет, больше не спрашивать',
  ],
  'el-GR': [
    'Να ενεργοποιηθεί το {{name}} για αυτόν τον πράκτορα;',
    'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία επεξεργάσιμων παρουσιάσεων, εγγράφων και υπολογιστικών φύλλων. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
    'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία αυτόνομων σελίδων HTML. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
    'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία και συσκευασία κινούμενων άβαταρ με διαφανές φόντο. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
    'Ενεργοποίηση και χρήση',
    'Όχι, να μην ερωτηθώ ξανά',
  ],
  'es-ES': [
    '¿Activar {{name}} para este agente?',
    'Esta habilidad integrada ayuda a crear presentaciones, documentos y hojas de cálculo editables. Se usará ahora y quedará activa solo para este agente.',
    'Esta habilidad integrada ayuda a crear páginas HTML independientes. Se usará ahora y quedará activa solo para este agente.',
    'Esta habilidad integrada ayuda a crear y empaquetar avatares animados con fondo transparente. Se usará ahora y quedará activa solo para este agente.',
    'Activar y usar',
    'No, no volver a preguntar',
  ],
  'fr-FR': [
    'Activer {{name}} pour cet agent ?',
    'Cette compétence intégrée aide à créer des présentations, des documents et des feuilles de calcul modifiables. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
    'Cette compétence intégrée aide à créer des pages HTML autonomes. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
    'Cette compétence intégrée aide à créer et empaqueter des avatars animés à fond transparent. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
    'Activer et utiliser',
    'Non, ne plus demander',
  ],
  'pt-PT': [
    'Ativar o {{name}} para este agente?',
    'Esta competência integrada ajuda a criar apresentações, documentos e folhas de cálculo editáveis. Será utilizada agora e ficará ativa apenas para este agente.',
    'Esta competência integrada ajuda a criar páginas HTML autónomas. Será utilizada agora e ficará ativa apenas para este agente.',
    'Esta competência integrada ajuda a criar e empacotar avatares animados com fundo transparente. Será utilizada agora e ficará ativa apenas para este agente.',
    'Ativar e utilizar',
    'Não, não voltar a perguntar',
  ],
  'ro-RO': [
    'Activați {{name}} pentru acest agent?',
    'Această funcție integrată ajută la crearea de prezentări, documente și foi de calcul editabile. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
    'Această funcție integrată ajută la crearea de pagini HTML autonome. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
    'Această funcție integrată ajută la crearea și împachetarea avatarurilor animate cu fundal transparent. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
    'Activați și utilizați',
    'Nu, nu mai întreba',
  ],
  'vi-VN': [
    'Bật {{name}} cho tác nhân này?',
    'Kỹ năng tích hợp này giúp tạo bản trình chiếu, tài liệu và bảng tính có thể chỉnh sửa. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
    'Kỹ năng tích hợp này giúp tạo các trang HTML độc lập. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
    'Kỹ năng tích hợp này giúp tạo và đóng gói avatar động nền trong suốt cho tác nhân. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
    'Bật và sử dụng',
    'Không, đừng hỏi lại',
  ],
  'tr-TR': [
    'Bu ajan için {{name}} etkinleştirilsin mi?',
    'Bu yerleşik beceri, düzenlenebilir sunumlar, belgeler ve elektronik tablolar oluşturmaya yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
    'Bu yerleşik beceri, bağımsız HTML sayfaları oluşturmaya yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
    'Bu yerleşik beceri, şeffaf arka planlı animasyonlu ajan avatarları oluşturup paketlemeye yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
    'Etkinleştir ve kullan',
    'Hayır, tekrar sorma',
  ],
};

export function builtInSkillQuestion(
  language: AppLanguage,
  name: BuiltInSkillName,
): AgentUserQuestions {
  const [question, office, html, avatar, accept, decline] = copy[language];
  const description =
    name === BUILT_IN_HTML_SKILL_NAME
      ? html
      : name === BUILT_IN_AVATAR_SKILL_NAME
        ? avatar
        : office;
  return {
    questions: [
      {
        id: name,
        question: question.replace('{{name}}', BUILT_IN_SKILL_TITLES[name]),
        description,
        selection: 'single',
        options: [
          { id: 'enable', label: accept },
          { id: 'continue', label: decline },
        ],
      },
    ],
  };
}
