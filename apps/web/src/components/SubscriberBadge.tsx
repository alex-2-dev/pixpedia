import { SUBSCRIPTION_NAME } from '@pixpedia/shared';
import { Px } from '../card/pixel';

/** Badge Pixpedia+ (12/12) : affiché à côté du pseudo tant que l'abonnement court. */
export function SubscriberBadge() {
  return (
    <span
      className="sub-badge"
      title={`Abonné ${SUBSCRIPTION_NAME}`}
      data-testid="subscriber-badge"
    >
      <Px name="crown" color="currentColor" scale={1} />
      {SUBSCRIPTION_NAME}
    </span>
  );
}
