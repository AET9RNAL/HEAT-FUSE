import { useI18n } from './useI18n'

interface ScopeText {
    id: string
    label: string
    description: string
}

/**
 * The texts of a permission in the App language. The runtime sends them in English, and that English text stays when
 * the catalogs do not know the permission, because the runtime can be newer than the App.
 */
export function useScopeText() {
    const { t, has } = useI18n()

    function scopeText(scope: ScopeText, field: 'label' | 'description'): string {
        const key = `permissionscopes.${scope.id}.${field}`
        return has(key) ? t(key) : scope[field]
    }

    return {
        scopeLabel: (scope: ScopeText) => scopeText(scope, 'label'),
        scopeDescription: (scope: ScopeText) => scopeText(scope, 'description'),
    }
}
