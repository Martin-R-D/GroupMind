import { ChevronDown } from "lucide-react";
import { Button } from "./ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.tsx";

interface Props {
  /** What is being chosen, for screen readers. */
  name: string;
  /** Text of the button. */
  current: string;
  value: string;
  options: { id: string; label: string; description?: string }[];
  onChange: (id: string) => void;
}

export function PickerMenu({ name, current, value, options, onChange }: Props) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`${name}: ${current}`} className="text-muted-foreground">
          {current} <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="max-h-80 max-w-80">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.id} value={option.id}>
              <span>
                {option.label}
                {option.description && (
                  <span className="text-muted-foreground block text-xs">{option.description}</span>
                )}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
