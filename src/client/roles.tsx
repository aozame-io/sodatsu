/** 見る人の立場を選ぶ引き出し。「めくる」の順番と、「組む」の最初の形が変わる。 */
import { BugIcon, FlaskIcon, GridIcon, HeartIcon, UserIcon, UsersIcon } from '@soroe/icons/preact';
import { ChoiceCard, Choices, Drawer, Muted, Stack, useToast } from '@soroe/ui/preact';

import { type RoleId, ROLES } from '../view/roles.ts';
import { panelsFor } from '../view/view.ts';
import { useApp } from './parts.tsx';

export const ROLE_DRAWER = 'role';
const ICONS: Record<RoleId, typeof BugIcon> = {
  solo: UserIcon,
  team: UsersIcon,
  oss: HeartIcon,
  ci: FlaskIcon,
};

export function RoleDrawer() {
  const { screen, view, setView } = useApp();
  const toast = useToast();
  const choose = (role: RoleId | null): void => {
    const before = view;
    setView({ ...view, role, panels: panelsFor(role, screen.choices) });
    toast(role === null ? 'どこにも寄せない形にした' : `「${ROLES[role].title}」の形にした`, {
      action: { label: '元に戻す', onPress: () => setView(before) },
    });
  };
  const card = (
    role: RoleId | null,
    title: string,
    about: string,
    icon: preact.ComponentChildren,
  ) => (
    <ChoiceCard
      key={title}
      type="radio"
      name="role"
      title={title}
      icon={icon}
      checked={view.role === role}
      onChange={() => choose(role)}
    >
      {about}
    </ChoiceCard>
  );
  return (
    <Drawer id={ROLE_DRAWER} side="bottom" title="見る人に合わせる" closeLabel="閉じる">
      <Stack gap="l">
        <Muted>
          「めくる」で先に出るものと、「組む」に並ぶものが変わる。数字は変わらない。自分で並べたパネルは置き換わる。
        </Muted>
        <Choices role="radiogroup" label="見る人">
          {card(null, 'まんべんなく', '悪くなったものから、変化の大きい順', <GridIcon />)}
          {Object.entries(ROLES).map(([id, { title, about }]) => {
            const Icon = ICONS[id as RoleId];
            return card(id as RoleId, title, about, <Icon />);
          })}
        </Choices>
      </Stack>
    </Drawer>
  );
}
