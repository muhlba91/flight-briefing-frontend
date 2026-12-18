import { ApiStatus } from "@/components/api-status";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const snapPoints = [0.5, 1];

export function HomePage() {
  return (
    <>
      <ApiStatus />
      <div className="flex flex-wrap gap-2">
        <Drawer snapPoints={snapPoints} showSwipeHandle>
          <DrawerTrigger render={<Button variant="outline" />}>Open drawer</DrawerTrigger>
          <DrawerContent>
            <DrawerHeader>
              <DrawerTitle>Drawer</DrawerTitle>
              <DrawerDescription>Drag to move between the two snap points.</DrawerDescription>
            </DrawerHeader>
            <div className="p-4">
              <Input aria-label="Drawer input" placeholder="Focus to open the keyboard" />
            </div>
          </DrawerContent>
        </Drawer>
        <Sheet>
          <SheetTrigger render={<Button variant="outline" />}>Open sheet</SheetTrigger>
          <SheetContent>
            <SheetHeader>
              <SheetTitle>Sheet</SheetTitle>
              <SheetDescription>A panel at the side.</SheetDescription>
            </SheetHeader>
          </SheetContent>
        </Sheet>
        <Dialog>
          <DialogTrigger render={<Button variant="outline" />}>Open dialog</DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Dialog</DialogTitle>
              <DialogDescription>A modal window.</DialogDescription>
            </DialogHeader>
          </DialogContent>
        </Dialog>
      </div>
      <Collapsible>
        <CollapsibleTrigger render={<Button variant="ghost" />}>Show details</CollapsibleTrigger>
        <CollapsibleContent>
          <p className="text-sm">Collapsible content</p>
        </CollapsibleContent>
      </Collapsible>
      <Tabs defaultValue="first">
        <TabsList>
          <TabsTrigger value="first">First tab</TabsTrigger>
          <TabsTrigger value="second">Second tab</TabsTrigger>
        </TabsList>
        <TabsContent value="first">First panel</TabsContent>
        <TabsContent value="second">Second panel</TabsContent>
      </Tabs>
    </>
  );
}
