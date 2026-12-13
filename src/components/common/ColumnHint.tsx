import { Info } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

/** Column header label with an (i) that opens a plain-language explanation. */
export function ColumnHint({ label, hint }: { label: string; hint: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      {label}
      <Popover>
        <PopoverTrigger
          aria-label={hint}
          className="text-gray-400 hover:text-gray-600 focus-visible:text-gray-600"
        >
          <Info className="size-3.5" aria-hidden />
        </PopoverTrigger>
        <PopoverContent className="text-xs font-normal normal-case tracking-normal leading-relaxed">
          {hint}
        </PopoverContent>
      </Popover>
    </span>
  )
}
