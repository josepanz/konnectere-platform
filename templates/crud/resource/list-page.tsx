import { ResourceListPage } from '../_kit/list-view';
import { __res__Client, __res__Resource } from './resource';

export default function __Res__ListPage() {
  return <ResourceListPage resource={__res__Resource} client={__res__Client} />;
}
