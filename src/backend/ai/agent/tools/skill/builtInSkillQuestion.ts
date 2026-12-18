import {
  BUILT_IN_HTML_SKILL_NAME,
  BUILT_IN_OFFICE_SKILL_NAME,
  BUILT_IN_SKILL_TITLES,
  BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME,
  type BuiltInSkillName,
} from '@cherrystudio/mobile-skills';

import type { AgentUserQuestions } from '@/shared/contracts/agent';
import type { AppLanguage } from '@/shared/utils/languages';

type BuiltInSkillCopy = {
  question: string;
  descriptions: Record<BuiltInSkillName, string>;
  accept: string;
  decline: string;
};

const copy: Record<AppLanguage, BuiltInSkillCopy> = {
  'zh-CN': {
    question: '为当前智能体启用 {{name}}？',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        '这是 Cherry Studio 的内置技能，可帮助制作可编辑的演示文稿、文档和表格。启用后会立即用于本次任务，之后仅为当前智能体保留。',
      [BUILT_IN_HTML_SKILL_NAME]:
        '这是 Cherry Studio 的内置技能，可帮助制作独立的 HTML 网页文件。启用后会立即用于本次任务，之后仅为当前智能体保留。',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        '这是 Cherry Studio 的内置技能，可跨小红书、知乎、B站、Reddit 和 X 汇总真实口碑并安全准备社交平台草稿。启用后会立即用于本次任务，之后仅为当前智能体保留。',
    },
    accept: '启用并使用',
    decline: '不用，不再询问',
  },
  'zh-TW': {
    question: '要為目前的智能體啟用 {{name}} 嗎？',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        '這項 Cherry Studio 內建技能可協助製作可編輯的簡報、文件和試算表。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
      [BUILT_IN_HTML_SKILL_NAME]:
        '這項 Cherry Studio 內建技能可協助製作獨立的 HTML 網頁檔案。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        '這項 Cherry Studio 內建技能可跨小紅書、知乎、Bilibili、Reddit 與 X 整理真實評價並安全準備社群草稿。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
    },
    accept: '啟用並使用',
    decline: '不用，不再詢問',
  },
  'en-US': {
    question: 'Enable {{name}} for this agent?',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        'This built-in skill helps create editable presentations, documents and spreadsheets. It will be used now and stay enabled for this agent only.',
      [BUILT_IN_HTML_SKILL_NAME]:
        'This built-in skill helps create standalone HTML pages. It will be used now and stay enabled for this agent only.',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        'This built-in skill synthesizes real community opinions across Xiaohongshu, Zhihu, Bilibili, Reddit, and X, and safely prepares social drafts for manual confirmation. It will be used now and stay enabled for this agent only.',
    },
    accept: 'Enable and use',
    decline: 'No, don’t ask again',
  },
  'de-DE': {
    question: '{{name}} für diesen Agenten aktivieren?',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        'Dieser integrierte Skill hilft beim Erstellen bearbeitbarer Präsentationen, Dokumente und Tabellen. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
      [BUILT_IN_HTML_SKILL_NAME]:
        'Dieser integrierte Skill hilft beim Erstellen eigenständiger HTML-Seiten. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        'Dieser integrierte Skill fasst echte Nutzermeinungen über Xiaohongshu, Zhihu, Bilibili, Reddit und X zusammen und bereitet Social-Entwürfe zur manuellen Bestätigung vor. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
    },
    accept: 'Aktivieren und nutzen',
    decline: 'Nein, nicht erneut fragen',
  },
  'ja-JP': {
    question: 'このエージェントで {{name}} を有効にしますか？',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        '編集可能なスライド、文書、表計算ファイルを作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
      [BUILT_IN_HTML_SKILL_NAME]:
        '単独で開ける HTML ファイルを作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        'Xiaohongshu・Zhihu・Bilibili・Reddit・X のリアルな口コミを横断分析し、手動確認前提で下書きを作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
    },
    accept: '有効にして使う',
    decline: '使わない（今後は確認しない）',
  },
  'ru-RU': {
    question: 'Включить {{name}} для этого агента?',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        'Встроенный навык помогает создавать редактируемые презентации, документы и таблицы. Он будет использован сейчас и останется включённым только для этого агента.',
      [BUILT_IN_HTML_SKILL_NAME]:
        'Встроенный навык помогает создавать автономные HTML-страницы. Он будет использован сейчас и останется включённым только для этого агента.',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        'Встроенный навык обобщает реальные мнения пользователей в Xiaohongshu, Zhihu, Bilibili, Reddit и X и безопасно готовит черновики постов с ручным подтверждением. Он будет использован сейчас и останется включённым только для этого агента.',
    },
    accept: 'Включить и использовать',
    decline: 'Нет, больше не спрашивать',
  },
  'el-GR': {
    question: 'Να ενεργοποιηθεί το {{name}} για αυτόν τον πράκτορα;',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία επεξεργάσιμων παρουσιάσεων, εγγράφων και υπολογιστικών φύλλων. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
      [BUILT_IN_HTML_SKILL_NAME]:
        'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία αυτόνομων σελίδων HTML. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        'Αυτή η ενσωματωμένη δεξιότητα συνθέτει πραγματικές απόψεις σε Xiaohongshu, Zhihu, Bilibili, Reddit και X και ετοιμάζει με ασφάλεια προσχέδια προς χειροκίνητη επιβεβαίωση. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
    },
    accept: 'Ενεργοποίηση και χρήση',
    decline: 'Όχι, να μην ερωτηθώ ξανά',
  },
  'es-ES': {
    question: '¿Activar {{name}} para este agente?',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        'Esta habilidad integrada ayuda a crear presentaciones, documentos y hojas de cálculo editables. Se usará ahora y quedará activa solo para este agente.',
      [BUILT_IN_HTML_SKILL_NAME]:
        'Esta habilidad integrada ayuda a crear páginas HTML independientes. Se usará ahora y quedará activa solo para este agente.',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        'Esta habilidad integrada sintetiza opiniones reales en Xiaohongshu, Zhihu, Bilibili, Reddit y X, y prepara borradores sociales con confirmación manual obligatoria. Se usará ahora y quedará activa solo para este agente.',
    },
    accept: 'Activar y usar',
    decline: 'No, no volver a preguntar',
  },
  'fr-FR': {
    question: 'Activer {{name}} pour cet agent ?',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        'Cette compétence intégrée aide à créer des présentations, des documents et des feuilles de calcul modifiables. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
      [BUILT_IN_HTML_SKILL_NAME]:
        'Cette compétence intégrée aide à créer des pages HTML autonomes. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        'Cette compétence intégrée synthétise les avis réels sur Xiaohongshu, Zhihu, Bilibili, Reddit et X, et prépare des brouillons avec confirmation manuelle obligatoire. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
    },
    accept: 'Activer et utiliser',
    decline: 'Non, ne plus demander',
  },
  'pt-PT': {
    question: 'Ativar o {{name}} para este agente?',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        'Esta competência integrada ajuda a criar apresentações, documentos e folhas de cálculo editáveis. Será utilizada agora e ficará ativa apenas para este agente.',
      [BUILT_IN_HTML_SKILL_NAME]:
        'Esta competência integrada ajuda a criar páginas HTML autónomas. Será utilizada agora e ficará ativa apenas para este agente.',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        'Esta competência integrada sintetiza opiniões reais no Xiaohongshu, Zhihu, Bilibili, Reddit e X, e prepara rascunhos com confirmação manual obrigatória. Será utilizada agora e ficará ativa apenas para este agente.',
    },
    accept: 'Ativar e utilizar',
    decline: 'Não, não voltar a perguntar',
  },
  'ro-RO': {
    question: 'Activați {{name}} pentru acest agent?',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        'Această funcție integrată ajută la crearea de prezentări, documente și foi de calcul editabile. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
      [BUILT_IN_HTML_SKILL_NAME]:
        'Această funcție integrată ajută la crearea de pagini HTML autonome. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        'Această funcție integrată sintetizează opinii reale din Xiaohongshu, Zhihu, Bilibili, Reddit și X și pregătește ciorne sociale cu confirmare manuală obligatorie. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
    },
    accept: 'Activați și utilizați',
    decline: 'Nu, nu mai întreba',
  },
  'vi-VN': {
    question: 'Bật {{name}} cho tác nhân này?',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        'Kỹ năng tích hợp này giúp tạo bản trình chiếu, tài liệu và bảng tính có thể chỉnh sửa. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
      [BUILT_IN_HTML_SKILL_NAME]:
        'Kỹ năng tích hợp này giúp tạo các trang HTML độc lập. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        'Kỹ năng tích hợp này tổng hợp đánh giá thực tế trên Xiaohongshu, Zhihu, Bilibili, Reddit và X, đồng thời chuẩn bị bản nháp đăng bài có xác nhận thủ công bắt buộc. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
    },
    accept: 'Bật và sử dụng',
    decline: 'Không, đừng hỏi lại',
  },
  'tr-TR': {
    question: 'Bu ajan için {{name}} etkinleştirilsin mi?',
    descriptions: {
      [BUILT_IN_OFFICE_SKILL_NAME]:
        'Bu yerleşik beceri, düzenlenebilir sunumlar, belgeler ve elektronik tablolar oluşturmaya yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
      [BUILT_IN_HTML_SKILL_NAME]:
        'Bu yerleşik beceri, bağımsız HTML sayfaları oluşturmaya yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
      [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]:
        'Bu yerleşik beceri Xiaohongshu, Zhihu, Bilibili, Reddit ve X üzerindeki gerçek kullanıcı görüşlerini özetler ve zorunlu manuel onaylı sosyal taslaklar hazırlar. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
    },
    accept: 'Etkinleştir ve kullan',
    decline: 'Hayır, tekrar sorma',
  },
};

export function builtInSkillQuestion(
  language: AppLanguage,
  name: BuiltInSkillName,
): AgentUserQuestions {
  const entry = copy[language];
  return {
    questions: [
      {
        id: name,
        question: entry.question.replace('{{name}}', BUILT_IN_SKILL_TITLES[name]),
        description: entry.descriptions[name],
        selection: 'single',
        options: [
          { id: 'enable', label: entry.accept },
          { id: 'continue', label: entry.decline },
        ],
      },
    ],
  };
}
