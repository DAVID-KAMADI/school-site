import { Component, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ProfileSettings } from '../core/profile-settings';

/** Admin → My account: the signed-in staff member's profile, picture, password and devices. */
@Component({
  selector: 'app-account',
  imports: [ProfileSettings],
  template: `<app-profile-settings signedOutUrl="/" />`,
})
export class Account {
  constructor() {
    inject(Title).setTitle('My account | Admin');
  }
}
