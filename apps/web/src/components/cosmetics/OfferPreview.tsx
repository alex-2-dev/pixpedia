import { Avatar } from '../community/Avatar';
import { Pix } from '../../pix/Pix';
import { DecorBackOf, FramedAvatar, ProfileBackdrop } from './ShopLooks';

/** Ce qu'il faut d'une offre (Octets ou éclats liés) pour la montrer. */
export interface PreviewableOffer {
  kind: string;
  name: string;
  pix?: { code: string; slot: string | null; grid: string[] | null };
  title?: string;
  /** Objet de profil (`shop:<type>:<code>`). */
  ref?: string;
}

/** Aperçu d'une offre : Pix habillé, titre, ou l'objet de profil lui-même. */
export function OfferPreview({ offer: o }: { offer: PreviewableOffer }) {
  if (o.pix) {
    return <Pix size={3} still outfit={{ [o.pix.slot ?? 'head']: o.pix.code }} label={o.name} />;
  }
  if (o.kind === 'title') return <span className="octets-title">« {o.title} »</span>;
  const ref = o.ref ?? '';
  if (o.kind === 'avatar') return <Avatar avatar={ref} color="#4FE3D1" size={56} label={o.name} />;
  if (o.kind === 'frame') {
    return (
      <FramedAvatar refId={ref}>
        <Avatar avatar="logo" color="#4FE3D1" size={48} />
      </FramedAvatar>
    );
  }
  if (o.kind === 'background') {
    return (
      <span className="shop-look-bg octets-bg-preview">
        <ProfileBackdrop refId={ref} />
      </span>
    );
  }
  return (
    <span className="shop-look-back">
      <span className="shop-look-back-inner">
        <DecorBackOf refId={ref} />
      </span>
    </span>
  );
}
