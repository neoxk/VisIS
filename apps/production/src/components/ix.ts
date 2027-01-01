// The parts of Siemens iX used here, as plain web components. React 19 passes props and events to them by itself.
import type { ClassAttributes, HTMLAttributes } from 'react'
import { defineCustomElement as application } from '@siemens/ix/components/ix-application.js'
import { defineCustomElement as header } from '@siemens/ix/components/ix-application-header.js'
import { defineCustomElement as menu } from '@siemens/ix/components/ix-menu.js'
import { defineCustomElement as menuItem } from '@siemens/ix/components/ix-menu-item.js'
import { defineCustomElement as icon } from '@siemens/ix-icons/components/ix-icon.js'

for (const define of [icon, application, header, menu, menuItem]) define()

type Tag<P = object> = ClassAttributes<HTMLElement> & HTMLAttributes<HTMLElement> & P
declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'ix-application': Tag
      'ix-application-header': Tag<{ name?: string }>
      'ix-menu': Tag<{ pinned?: boolean; startExpanded?: boolean }>
      'ix-menu-item': Tag<{ label?: string; icon?: string; href?: string; active?: boolean }>
    }
  }
}
